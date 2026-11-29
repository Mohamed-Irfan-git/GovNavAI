"use client";

/**
 * Voice hooks used across the citizen app.
 *
 * - useVoiceInput(lang, onText): speak a question. The engine is the best one both the
 *   server (/v1/voice/capabilities) and this browser support: Gemini Live streaming,
 *   a recorded clip transcribed by Gemini, or the browser's own recogniser.
 * - useReadAloud(): read an answer aloud with Gemini TTS, or the browser's voice for
 *   that language if one is installed. Never reads Sinhala with an English voice.
 *
 * An engine that fails falls back to the next one. A failure is remembered for the rest
 * of the page visit only when it will keep failing: per language (the recogniser has no
 * Sinhala) or for every language (the service is down). Network blips are just retried.
 * Audio is kept in memory for one question or one answer and never stored.
 */
import type { VoiceCapabilities } from "@govnav/shared";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useI18n } from "@/components/providers/i18n-provider";
import type { Lang } from "@/i18n/dictionaries";
import { ApiError } from "@/lib/api";
import { capabilitiesSnapshot, loadCapabilities, subscribeCapabilities, voiceApi } from "@/lib/voice-api";
import {
  BCP47,
  browserVoiceFor,
  clipForSpeech,
  failedFor,
  pickSttEngine,
  pickTtsEngine,
  synthesisLangsOf,
  ttsFailureIsLasting,
  withFailure,
  type BrowserVoiceEnv,
  type FailScope,
  type SttEngine,
  type TtsEngine,
} from "@/lib/voice-engine";
// The recorders (mic capture, Gemini Live, the browser recogniser) load on the first tap of
// the mic, so they are not in the first load of every page with an ask bar.
import type { SttSession, VoiceErrorCode } from "@/lib/voice-input";

const loadRecorders = () => import("@/lib/voice-input");

export type { VoiceErrorCode } from "@/lib/voice-input";

// ---- shared voice state (module memory) ---------------------------------------------

interface VoiceState {
  caps: VoiceCapabilities | null;
  env: BrowserVoiceEnv;
  /** Failure keys, see failureKey(): "si:browser", "*:gemini-live". */
  failedStt: ReadonlySet<string>;
  failedTts: ReadonlySet<TtsEngine>;
}

const NO_ENV: BrowserVoiceEnv = {
  getUserMedia: false,
  audioWorklet: false,
  mediaRecorder: false,
  webSpeech: false,
  audioPlayback: false,
  synthesisLangs: new Set(),
};
/** 20 ms of silence (8 kHz mono 16-bit WAV), played inside the tap to unlock audio on Safari. */
const SILENT_WAV =
  "data:audio/wav;base64,UklGRsQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YaAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const SERVER_STATE: VoiceState = { caps: null, env: NO_ENV, failedStt: new Set(), failedTts: new Set() };

function synthesisVoices(): SpeechSynthesisVoice[] {
  try {
    return "speechSynthesis" in window ? window.speechSynthesis.getVoices() : [];
  } catch {
    return [];
  }
}

function detectEnv(): BrowserVoiceEnv {
  let audioPlayback = false;
  try {
    audioPlayback = typeof Audio !== "undefined" && new Audio().canPlayType("audio/wav") !== "";
  } catch {
    audioPlayback = false;
  }
  return {
    getUserMedia: window.isSecureContext && typeof navigator.mediaDevices?.getUserMedia === "function",
    audioWorklet: typeof AudioContext !== "undefined" && typeof AudioWorkletNode !== "undefined",
    mediaRecorder: typeof MediaRecorder !== "undefined",
    webSpeech: "SpeechRecognition" in window || "webkitSpeechRecognition" in window,
    audioPlayback,
    synthesisLangs: synthesisLangsOf(synthesisVoices()),
  };
}

let state: VoiceState | null = null;
const listeners = new Set<() => void>();
let wired = false;

function current(): VoiceState {
  state ??= { caps: capabilitiesSnapshot(), env: detectEnv(), failedStt: new Set(), failedTts: new Set() };
  return state;
}

function update(patch: Partial<VoiceState>): void {
  state = { ...current(), ...patch };
  for (const fn of listeners) fn();
}

function wire(): void {
  if (wired) return;
  wired = true;
  subscribeCapabilities(() => update({ caps: capabilitiesSnapshot() }));
  void loadCapabilities();
  if ("speechSynthesis" in window) {
    // Voices load asynchronously in most browsers.
    window.speechSynthesis.addEventListener("voiceschanged", () => {
      update({ env: { ...current().env, synthesisLangs: synthesisLangsOf(synthesisVoices()) } });
    });
  }
}

function subscribe(fn: () => void): () => void {
  wire();
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function useVoiceState(): VoiceState {
  return useSyncExternalStore(subscribe, current, () => SERVER_STATE);
}

function markSttFailed(engine: SttEngine, lang: Lang, scope: FailScope): void {
  if (scope === "none") return;
  update({ failedStt: withFailure(current().failedStt, engine, lang, scope) });
}

/** Network failures in a row on read-aloud (see ttsFailureIsLasting). */
let ttsNetworkStrikes = 0;

/** A polite screen-reader announcement (plain text; the region is created once). */
function announce(text: string): void {
  try {
    let region = document.getElementById("govnav-voice-announcer");
    if (!region) {
      region = document.createElement("div");
      region.id = "govnav-voice-announcer";
      region.className = "sr-only";
      region.setAttribute("role", "status");
      region.setAttribute("aria-live", "polite");
      document.body.appendChild(region);
    }
    const target = region;
    target.textContent = "";
    // Set after a tick so the same message is announced again on a second failure.
    setTimeout(() => {
      target.textContent = text;
    }, 50);
  } catch {
    // Announcing is a nicety.
  }
}

function markTtsFailed(engine: TtsEngine): void {
  update({ failedTts: new Set([...current().failedTts, engine]) });
}

// ---- read aloud --------------------------------------------------------------------

/**
 * Read-aloud. `supported` is for the app's language (or `lang` if given); use
 * `supportedFor(lang)` when an answer is in another language.
 */
export function useReadAloud(lang?: Lang) {
  const { t, lang: uiLang } = useI18n();
  const voice = useVoiceState();
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  /** The answer whose read-aloud just failed (cleared on the next tap). */
  const [failedId, setFailedId] = useState<string | null>(null);
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);
  const activeId = useRef<string | null>(null);
  const playback = useRef<{ stop(): void } | null>(null);

  const supportedFor = useCallback(
    (l: Lang) => pickTtsEngine(voice.caps, l, voice.env, voice.failedTts) !== "none",
    [voice],
  );
  const supported = supportedFor(lang ?? uiLang);

  const stopPlayback = useCallback(() => {
    playback.current?.stop();
    playback.current = null;
  }, []);

  const finished = useCallback((id: string) => {
    if (activeId.current !== id) return;
    activeId.current = null;
    playback.current = null;
    setSpeakingId(null);
    setLoadingId(null);
  }, []);

  useEffect(() => stopPlayback, [stopPlayback]);

  const failed = useCallback(
    (id: string) => {
      if (activeId.current !== id) return;
      finished(id);
      setFailedId(id);
      announce(tRef.current("voice.readFailed"));
    },
    [finished],
  );

  const speak = useCallback(
    (id: string, text: string, l: Lang) => {
      const same = activeId.current === id;
      stopPlayback();
      activeId.current = null;
      setLoadingId(null);
      setFailedId(null);
      if (same) {
        setSpeakingId(null);
        return;
      }
      const words = clipForSpeech(text);
      if (!words) return;

      const viaBrowser = () => {
        const synth = window.speechSynthesis;
        const v = browserVoiceFor(synth.getVoices(), l);
        if (!v) return failed(id);
        synth.cancel();
        const u = new SpeechSynthesisUtterance(words);
        u.lang = BCP47[l];
        u.voice = v;
        u.rate = 0.92;
        u.onend = () => finished(id);
        u.onerror = (e) => (e.error === "interrupted" || e.error === "canceled" ? finished(id) : failed(id));
        playback.current = { stop: () => synth.cancel() };
        synth.speak(u);
      };

      const viaServer = (engine: TtsEngine) => {
        const abort = new AbortController();
        let url: string | null = null;
        // Safari lets an element play sound only if play() first ran inside the tap, and
        // Gemini TTS can take a few seconds: unlock this element now with a moment of silence.
        let audio: HTMLAudioElement | null = new Audio(SILENT_WAV);
        void audio.play().catch(() => undefined);
        const release = () => {
          abort.abort();
          if (audio) {
            audio.onended = null;
            audio.onerror = null;
            audio.pause();
          }
          if (url) URL.revokeObjectURL(url);
          audio = null;
          url = null;
        };
        const fallBack = (markFailed: boolean) => {
          if (activeId.current !== id) return;
          release();
          setLoadingId(null);
          if (markFailed) markTtsFailed(engine);
          const s = current();
          const next = pickTtsEngine(s.caps, l, s.env, new Set([...s.failedTts, engine]));
          if (next === "browser") viaBrowser();
          else failed(id);
        };
        playback.current = { stop: release };
        setLoadingId(id);
        voiceApi
          .tts(words, l, abort.signal)
          .then((blob) => {
            if (abort.signal.aborted || activeId.current !== id || !audio) return;
            ttsNetworkStrikes = 0;
            url = URL.createObjectURL(blob);
            audio.pause();
            audio.src = url;
            audio.onended = () => {
              release();
              finished(id);
            };
            audio.onerror = () => fallBack(true);
            setLoadingId(null);
            return audio.play();
          })
          .catch((err: unknown) => {
            if (abort.signal.aborted) return;
            // Only lasting failures skip Gemini TTS for the visit (see ttsFailureIsLasting);
            // a timeout, a busy server or a blocked autoplay falls back for this answer only.
            if (err instanceof ApiError && err.kind === "network") ttsNetworkStrikes += 1;
            const lasting = ttsFailureIsLasting(err instanceof ApiError ? err.kind : null, ttsNetworkStrikes);
            if (lasting) ttsNetworkStrikes = 0;
            fallBack(lasting);
          });
      };

      const s = current();
      const engine = pickTtsEngine(s.caps, l, s.env, s.failedTts);
      if (engine === "none") return;
      activeId.current = id;
      setSpeakingId(id);
      if (engine === "browser") viaBrowser();
      else viaServer(engine);
    },
    [failed, finished, stopPlayback],
  );

  return { speak, speakingId, supported, supportedFor, loadingId, failedId };
}

// ---- voice input -------------------------------------------------------------------

export type VoiceStatus = "idle" | "starting" | "listening" | "transcribing" | "error";

/**
 * Voice input. `onText` receives the final transcript (for the citizen to check; the
 * caller decides what to do with it). `toggle` starts, or stops while listening.
 */
export function useVoiceInput(lang: Lang, onText: (text: string) => void) {
  const voice = useVoiceState();
  const [status, setStatus] = useState<VoiceStatus>("idle");
  const [interim, setInterim] = useState("");
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<VoiceErrorCode | null>(null);
  const [engine, setEngine] = useState<SttEngine | null>(null);
  const session = useRef<SttSession | null>(null);
  const run = useRef(0);
  const onTextRef = useRef(onText);

  useEffect(() => {
    onTextRef.current = onText;
  }, [onText]);

  const nextEngine = pickSttEngine(voice.caps, lang, voice.env, failedFor(voice.failedStt, lang));
  const supported = nextEngine !== "none";
  /** Voice works in this browser, just not for this language. */
  const languageUnsupported =
    !supported && pickSttEngine(voice.caps, lang, voice.env, failedFor(voice.failedStt, "*")) !== "none";
  const maxSeconds = voice.caps?.maxClipSeconds ?? 30;

  const cancel = useCallback(() => {
    run.current += 1;
    session.current?.cancel();
    session.current = null;
    setStatus("idle");
    setInterim("");
    setLevel(0);
  }, []);

  // A new language or leaving the screen ends any listening session.
  useEffect(() => cancel, [cancel, lang]);

  const start = useCallback(async () => {
    const id = ++run.current;
    const live = () => run.current === id;
    setError(null);
    setInterim("");
    setLevel(0);
    setStatus("starting");
    const s = current();
    const skip = failedFor(s.failedStt, lang);
    const clipSeconds = s.caps?.maxClipSeconds ?? 30;
    let lastCode: VoiceErrorCode =
      pickSttEngine(s.caps, lang, s.env, failedFor(s.failedStt, "*")) === "none" ? "unsupported" : "lang_unsupported";
    let choice = pickSttEngine(s.caps, lang, s.env, skip);
    let recorders: Awaited<ReturnType<typeof loadRecorders>>;
    try {
      recorders = await loadRecorders();
    } catch {
      if (!live()) return;
      setError("failed");
      setStatus("error");
      return;
    }
    if (!live()) return;
    const { STT_STARTERS, VoiceStartError } = recorders;
    while (choice !== "none") {
      const using: Exclude<SttEngine, "none"> = choice;
      try {
        const handle = await STT_STARTERS[using]({
          lang,
          maxSeconds: clipSeconds,
          handlers: {
            onListening: () => {
              if (live()) setStatus("listening");
            },
            onTranscribing: () => {
              if (!live()) return;
              setLevel(0);
              setStatus("transcribing");
            },
            onInterim: (text) => {
              if (live()) setInterim(text);
            },
            onLevel: (value) => {
              if (live()) setLevel(value);
            },
            onFinal: (text) => {
              if (!live()) return;
              session.current = null;
              setStatus("idle");
              setInterim("");
              setLevel(0);
              onTextRef.current(text);
            },
            onError: (code, scope) => {
              if (!live()) return;
              session.current = null;
              markSttFailed(using, lang, scope);
              setLevel(0);
              setInterim("");
              setError(code);
              setStatus("error");
            },
          },
        });
        if (!live()) {
          handle.cancel();
          return;
        }
        session.current = handle;
        setEngine(using);
        return;
      } catch (err) {
        if (!live()) return;
        const e = err instanceof VoiceStartError ? err : new VoiceStartError("failed", true);
        if (!e.tryNext) {
          setError(e.code);
          setStatus("error");
          return;
        }
        markSttFailed(using, lang, e.scope);
        skip.add(using);
        lastCode = e.code;
        choice = pickSttEngine(s.caps, lang, s.env, skip);
      }
    }
    setError(lastCode);
    setStatus("error");
  }, [lang]);

  const stop = useCallback(() => {
    if (status === "starting") cancel();
    else session.current?.stop();
  }, [cancel, status]);

  const toggle = useCallback(() => {
    if (status === "listening" || status === "starting") stop();
    else if (status === "transcribing") cancel();
    else void start();
  }, [cancel, start, status, stop]);

  const dismissError = useCallback(() => {
    setError(null);
    setStatus((s) => (s === "error" ? "idle" : s));
  }, []);

  return {
    listening: status === "listening",
    supported,
    languageUnsupported,
    toggle,
    status,
    interim,
    level,
    error,
    engine: engine ?? nextEngine,
    maxSeconds,
    stop,
    cancel,
    dismissError,
  };
}
