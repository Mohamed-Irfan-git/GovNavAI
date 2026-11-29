/**
 * The three voice-input engines behind useVoiceInput (lib/speech.ts):
 *
 * - gemini-live:  microphone -> AudioWorklet -> 16 kHz PCM -> Gemini Live API, with a
 *                 single-use ephemeral token; the interim transcript shows as you speak.
 * - gemini-audio: one MediaRecorder clip (auto-stops at the clip limit) -> /v1/voice/transcribe.
 * - browser:      the browser's own Web Speech recogniser.
 *
 * Audio only ever lives in memory for the length of one question. Nothing is stored.
 */
import type { Session } from "@google/genai";
import type { Lang } from "@/i18n/dictionaries";
import { ApiError } from "@/lib/api";
import { voiceApi } from "@/lib/voice-api";
import { BCP47, joinTranscript, type FailScope, type SttEngine } from "@/lib/voice-engine";
import { downsampleToPcm16, levelOf, LIVE_SAMPLE_RATE, pcm16ToBase64 } from "@/lib/voice-pcm";

export type VoiceErrorCode =
  | "mic_denied"
  | "no_mic"
  | "no_speech"
  | "busy"
  | "too_long"
  | "failed"
  | "lang_unsupported"
  | "unsupported";

export interface SttHandlers {
  onListening(): void;
  onTranscribing(): void;
  onInterim(text: string): void;
  onLevel(level: number): void;
  onFinal(text: string): void;
  /** `scope` says how long to skip this engine: this attempt, this language, or every language. */
  onError(code: VoiceErrorCode, scope: FailScope): void;
}

export interface SttSession {
  /** Stop listening and turn what was said into text. */
  stop(): void;
  /** Stop and throw everything away. No callbacks follow. */
  cancel(): void;
}

export interface SttStartOptions {
  lang: Lang;
  maxSeconds: number;
  handlers: SttHandlers;
}

/**
 * Thrown before a session starts. `tryNext` means another engine may still work this
 * attempt; `scope` says whether to keep skipping this engine afterwards.
 */
export class VoiceStartError extends Error {
  constructor(
    public readonly code: VoiceErrorCode,
    public readonly tryNext: boolean,
    public readonly scope: FailScope = "engine",
  ) {
    super(code);
  }
}

const WORKLET_URL = "/voice/pcm-capture-worklet.js";
const MAX_CLIP_BYTES = 4 * 1024 * 1024;

// ---- shared helpers ---------------------------------------------------------------

async function openMic(): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (err) {
    const name = err instanceof DOMException ? err.name : "";
    if (name === "NotAllowedError" || name === "SecurityError") throw new VoiceStartError("mic_denied", false);
    if (name === "NotFoundError" || name === "OverconstrainedError") throw new VoiceStartError("no_mic", false);
    throw new VoiceStartError("failed", true, "none");
  }
}

function closeStream(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}

/** A level meter for a stream, ~15 updates a second. */
function startMeter(stream: MediaStream, onLevel: (level: number) => void): { stop(): void } {
  let ctx: AudioContext | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  try {
    ctx = new AudioContext();
    if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    timer = setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      onLevel(levelOf(buf));
    }, 66);
  } catch {
    // The meter is a nicety; recording works without it.
  }
  return {
    stop() {
      if (timer) clearInterval(timer);
      void ctx?.close().catch(() => undefined);
    },
  };
}

export function apiErrorCode(err: unknown): { code: VoiceErrorCode; scope: FailScope } {
  const kind = err instanceof ApiError ? err.kind : "server";
  if (kind === "rate_limited") return { code: "busy", scope: "none" };
  if (kind === "bad_input") return { code: "failed", scope: "none" };
  // A dropped connection or a timeout is worth retrying on the same engine.
  if (kind === "network") return { code: "failed", scope: "none" };
  // unavailable (503), server (502), not_found: the service can't do this, so the next
  // tap uses the next engine (in the end, the browser's own) in every language.
  return { code: "failed", scope: "engine" };
}

// ---- gemini-audio: one recorded clip ------------------------------------------------

const RECORDER_TYPES = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4", "audio/webm"];

function recorderMime(): string | undefined {
  return RECORDER_TYPES.find((t) => typeof MediaRecorder.isTypeSupported === "function" && MediaRecorder.isTypeSupported(t));
}

export async function startClip({ lang, maxSeconds, handlers }: SttStartOptions): Promise<SttSession> {
  const stream = await openMic();
  const mime = recorderMime();
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32_000 } : undefined);
  } catch {
    closeStream(stream);
    throw new VoiceStartError("failed", true);
  }
  const chunks: Blob[] = [];
  const meter = startMeter(stream, handlers.onLevel);
  const abort = new AbortController();
  let cancelled = false;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    clearTimeout(limit);
    meter.stop();
    closeStream(stream);
  };

  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };
  recorder.onerror = () => {
    release();
    if (!cancelled) handlers.onError("failed", "engine");
    cancelled = true;
  };
  recorder.onstop = async () => {
    release();
    if (cancelled) return;
    const clip = new Blob(chunks, { type: recorder.mimeType || mime || "audio/webm" });
    chunks.length = 0;
    if (clip.size === 0) return handlers.onError("no_speech", "none");
    if (clip.size > MAX_CLIP_BYTES) return handlers.onError("too_long", "none");
    handlers.onTranscribing();
    try {
      const res = await voiceApi.transcribe(clip, lang, abort.signal);
      if (cancelled) return;
      const text = res.text.trim();
      if (text) handlers.onFinal(text);
      else handlers.onError("no_speech", "none");
    } catch (err) {
      if (cancelled) return;
      const { code, scope } = apiErrorCode(err);
      handlers.onError(code, scope);
    }
  };

  const stopRecorder = () => {
    if (recorder.state !== "inactive") recorder.stop();
  };
  const limit = setTimeout(stopRecorder, maxSeconds * 1000);
  try {
    recorder.start(1000);
  } catch {
    // Never leave the microphone on when recording could not start.
    cancelled = true;
    release();
    throw new VoiceStartError("failed", true);
  }
  handlers.onListening();
  return {
    stop: stopRecorder,
    cancel() {
      cancelled = true;
      abort.abort();
      stopRecorder();
      release();
    },
  };
}

// ---- gemini-live: stream PCM to the Live API ----------------------------------------

export async function startLive({ lang, maxSeconds, handlers }: SttStartOptions): Promise<SttSession> {
  const stream = await openMic();
  let token;
  try {
    token = await voiceApi.liveToken(lang);
  } catch (err) {
    closeStream(stream);
    const { code, scope } = apiErrorCode(err);
    throw new VoiceStartError(code, true, scope);
  }

  let ctx: AudioContext | null = null;
  let node: AudioWorkletNode | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let audioOpen = true;
  const closeAudio = () => {
    if (!audioOpen) return;
    audioOpen = false;
    if (node) {
      node.port.postMessage("stop");
      node.port.onmessage = null;
      node.disconnect();
    }
    source?.disconnect();
    closeStream(stream);
    void ctx?.close().catch(() => undefined);
  };

  try {
    ctx = new AudioContext();
    // Created after awaits, so the browser may start it suspended (autoplay policy).
    if (ctx.state === "suspended") await ctx.resume();
    await ctx.audioWorklet.addModule(WORKLET_URL);
    node = new AudioWorkletNode(ctx, "govnav-pcm-capture", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    source = ctx.createMediaStreamSource(stream);
  } catch {
    closeAudio();
    throw new VoiceStartError("failed", true);
  }

  const parts: string[] = [];
  let phase: "connecting" | "open" | "ending" | "done" = "connecting";
  let closedEarly = false;
  let session: Session | null = null;
  let endTimer: ReturnType<typeof setTimeout> | null = null;
  let quietTimer: ReturnType<typeof setTimeout> | null = null;
  let limit: ReturnType<typeof setTimeout> | null = null;

  const clearTimers = () => {
    for (const t of [endTimer, quietTimer, limit]) if (t) clearTimeout(t);
  };
  const closeSession = () => {
    try {
      session?.close();
    } catch {
      // already closed
    }
  };
  const finish = () => {
    if (phase === "done") return;
    phase = "done";
    clearTimers();
    closeAudio();
    closeSession();
    const text = joinTranscript(parts);
    parts.length = 0;
    if (text) handlers.onFinal(text);
    else handlers.onError("no_speech", "none");
  };
  const fail = () => {
    if (phase === "done") return;
    if (parts.length > 0) return finish(); // keep what we already heard
    phase = "done";
    clearTimers();
    closeAudio();
    closeSession();
    handlers.onError("failed", "engine");
  };

  const stop = () => {
    if (phase !== "open") return;
    phase = "ending";
    closeAudio();
    handlers.onTranscribing();
    try {
      session?.sendRealtimeInput({ audioStreamEnd: true });
    } catch {
      // the socket is gone; finish with what we have
    }
    // Wait briefly for the last words, then finish.
    endTimer = setTimeout(finish, 2500);
  };

  try {
    const { GoogleGenAI, Modality } = await import("@google/genai");
    const ai = new GoogleGenAI({ apiKey: token.token, httpOptions: { apiVersion: token.apiVersion ?? "v1beta" } });
    session = await ai.live.connect({
      model: token.model,
      // The token locks the real config server-side (transcription only); this mirrors it.
      config: { responseModalities: [Modality.AUDIO], inputAudioTranscription: {} },
      callbacks: {
        onmessage: (msg) => {
          if (phase === "done") return;
          const heard = msg.serverContent?.inputTranscription;
          if (heard?.text) {
            parts.push(heard.text);
            handlers.onInterim(joinTranscript(parts));
            if (phase === "ending") {
              if (quietTimer) clearTimeout(quietTimer);
              quietTimer = setTimeout(finish, 900);
            }
          }
          if (heard?.finished) {
            // The citizen stopped speaking: end like the browser recogniser does.
            if (phase === "open") stop();
            else if (phase === "ending") finish();
          } else if (phase === "ending" && msg.serverContent?.turnComplete && parts.length > 0) {
            finish();
          }
        },
        onerror: () => {
          if (phase === "connecting") closedEarly = true;
          else if (phase === "open" || phase === "ending") fail();
        },
        onclose: () => {
          if (phase === "connecting") closedEarly = true;
          else if (phase === "open") fail();
          else if (phase === "ending") finish();
        },
      },
    });
    // A token the service rejects (expired, already used) closes the socket right after it opens.
    if (closedEarly) throw new Error("live session closed");
  } catch {
    phase = "done";
    closeAudio();
    closeSession();
    throw new VoiceStartError("failed", true);
  }

  const rate = Math.min(ctx.sampleRate, LIVE_SAMPLE_RATE);
  const mimeType = `audio/pcm;rate=${rate}`;
  node.port.onmessage = (e: MessageEvent<Float32Array>) => {
    if (phase !== "open" || !ctx) return;
    handlers.onLevel(levelOf(e.data));
    try {
      const pcm = downsampleToPcm16(e.data, ctx.sampleRate, rate);
      session?.sendRealtimeInput({ audio: { data: pcm16ToBase64(pcm), mimeType } });
    } catch {
      fail();
    }
  };
  source.connect(node);
  node.connect(ctx.destination); // the worklet outputs silence; this keeps it running
  phase = "open";
  limit = setTimeout(stop, maxSeconds * 1000);
  handlers.onListening();

  return {
    stop,
    cancel() {
      if (phase === "done") return;
      phase = "done";
      clearTimers();
      closeAudio();
      closeSession();
      parts.length = 0;
    },
  };
}

// ---- browser: Web Speech API ------------------------------------------------------

interface RecognitionResultList {
  length: number;
  [index: number]: { isFinal: boolean; 0?: { transcript: string } } | undefined;
}

interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((e: { results: RecognitionResultList }) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type RecognitionCtor = new () => Recognition;

export function recognitionCtor(): RecognitionCtor | undefined {
  if (typeof window === "undefined") return undefined;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export function browserErrorCode(error: string | undefined): { code: VoiceErrorCode; scope: FailScope } {
  switch (error) {
    case "not-allowed":
      return { code: "mic_denied", scope: "none" };
    case "audio-capture":
      return { code: "no_mic", scope: "none" };
    case "no-speech":
    case "aborted":
      return { code: "no_speech", scope: "none" };
    // The recogniser has no model for this language; other languages may still work.
    case "language-not-supported":
      return { code: "lang_unsupported", scope: "language" };
    // The browser has turned its speech service off for this page.
    case "service-not-allowed":
      return { code: "unsupported", scope: "engine" };
    // "network" and anything else: worth another tap on the same engine.
    default:
      return { code: "failed", scope: "none" };
  }
}

export async function startBrowser({ lang, maxSeconds, handlers }: SttStartOptions): Promise<SttSession> {
  const Ctor = recognitionCtor();
  if (!Ctor) throw new VoiceStartError("unsupported", true);
  const rec = new Ctor();
  rec.lang = BCP47[lang];
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;
  let finalText = "";
  let lastHeard = "";
  let done = false;

  rec.onstart = () => handlers.onListening();
  rec.onresult = (e) => {
    let interim = "";
    finalText = "";
    for (let i = 0; i < e.results.length; i++) {
      const result = e.results[i];
      const text = result?.[0]?.transcript ?? "";
      if (result?.isFinal) finalText += text;
      else interim += text;
    }
    lastHeard = joinTranscript([finalText, " ", interim]);
    handlers.onInterim(lastHeard);
  };
  rec.onerror = (e) => {
    if (done) return;
    done = true;
    clearTimeout(limit);
    const { code, scope } = browserErrorCode(e.error);
    // A "no speech" end after some words were heard still gives the citizen their words.
    if (code === "no_speech" && lastHeard) handlers.onFinal(lastHeard);
    else handlers.onError(code, scope);
  };
  rec.onend = () => {
    clearTimeout(limit);
    if (done) return;
    done = true;
    const text = joinTranscript([finalText]) || lastHeard;
    if (text) handlers.onFinal(text);
    else handlers.onError("no_speech", "none");
  };

  const limit = setTimeout(() => rec.stop(), maxSeconds * 1000);
  try {
    rec.start();
  } catch {
    clearTimeout(limit);
    throw new VoiceStartError("failed", true, "none");
  }
  return {
    stop() {
      if (done) return;
      handlers.onTranscribing();
      rec.stop();
    },
    cancel() {
      done = true;
      clearTimeout(limit);
      rec.abort();
    },
  };
}

export const STT_STARTERS: Record<Exclude<SttEngine, "none">, (o: SttStartOptions) => Promise<SttSession>> = {
  "gemini-live": startLive,
  "gemini-audio": startClip,
  browser: startBrowser,
};
