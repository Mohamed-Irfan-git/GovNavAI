/**
 * Which voice engine to use, per language. Pure functions, unit-tested.
 *
 * The server says what it can do (GET /v1/voice/capabilities); the browser says what
 * it can do (Web Speech, AudioWorklet, MediaRecorder, installed voices). The best engine
 * both sides support wins, and an engine that failed this session is skipped, so a
 * network error or a Gemini outage falls back to the browser's own engine.
 */
import type { VoiceCapabilities } from "@govnav/shared";
import type { Lang } from "@/i18n/dictionaries";

export type SttEngine = "gemini-live" | "gemini-audio" | "browser" | "none";
export type TtsEngine = "gemini-tts" | "cloud-tts" | "browser" | "none";

export interface BrowserVoiceEnv {
  /** navigator.mediaDevices.getUserMedia exists (needs a secure context). */
  getUserMedia: boolean;
  /** AudioContext + AudioWorkletNode exist, for streaming PCM to Gemini Live. */
  audioWorklet: boolean;
  /** MediaRecorder exists, for one recorded clip. */
  mediaRecorder: boolean;
  /** SpeechRecognition / webkitSpeechRecognition exists. */
  webSpeech: boolean;
  /** An <audio> element can play WAV. */
  audioPlayback: boolean;
  /** Languages that have an installed speechSynthesis voice. */
  synthesisLangs: ReadonlySet<Lang>;
}

/** Used when the capabilities call fails or the service is offline. */
export const BROWSER_ONLY: VoiceCapabilities = {
  stt: { si: "browser", ta: "browser", en: "browser" },
  tts: { si: "browser", ta: "browser", en: "browser" },
  mode: "offline",
  maxClipSeconds: 30,
};

/** BCP-47 tags for the browser's own engines. */
export const BCP47: Record<Lang, string> = { si: "si-LK", ta: "ta-LK", en: "en-LK" };

function sttAvailable(engine: SttEngine, env: BrowserVoiceEnv): boolean {
  switch (engine) {
    case "gemini-live":
      return env.getUserMedia && env.audioWorklet;
    case "gemini-audio":
      return env.getUserMedia && env.mediaRecorder;
    case "browser":
      return env.webSpeech;
    case "none":
      return false;
  }
}

/** Order to try STT engines in, starting from what the server offers for this language. */
export function sttChain(offered: string | undefined): SttEngine[] {
  switch (offered) {
    // A server that can mint Live tokens can also transcribe clips (same key).
    case "gemini-live":
      return ["gemini-live", "gemini-audio", "browser"];
    case "gemini-audio":
      return ["gemini-audio", "browser"];
    case "browser":
      return ["browser"];
    default:
      return [];
  }
}

/**
 * How far a failed engine is ruled out for the rest of the page visit:
 * - "none":     only this attempt (a network blip, a busy server).
 * - "language": this engine, for this language only (the recogniser has no Sinhala).
 * - "engine":   this engine for every language (no microphone API, the service is down).
 */
export type FailScope = "none" | "language" | "engine";

/** Key a failure is remembered under; "*" means every language. */
export function failureKey(engine: string, lang: Lang | "*"): string {
  return `${lang}:${engine}`;
}

/** Record a failure in a set of failure keys (returns a new set; "none" changes nothing). */
export function withFailure(
  failed: ReadonlySet<string>,
  engine: string,
  lang: Lang,
  scope: FailScope,
): ReadonlySet<string> {
  if (scope === "none") return failed;
  return new Set([...failed, failureKey(engine, scope === "engine" ? "*" : lang)]);
}

/** The engine names ruled out for one language ("*": ruled out everywhere), from failure keys. */
export function failedFor(failed: ReadonlySet<string>, lang: Lang | "*"): Set<string> {
  const out = new Set<string>();
  for (const key of failed) {
    const at = key.indexOf(":");
    const scope = key.slice(0, at);
    if (scope === "*" || scope === lang) out.add(key.slice(at + 1));
  }
  return out;
}

export function pickSttEngine(
  caps: VoiceCapabilities | null,
  lang: Lang,
  env: BrowserVoiceEnv,
  failed: ReadonlySet<string> = new Set(),
): SttEngine {
  const offered = (caps ?? BROWSER_ONLY).stt[lang];
  for (const engine of sttChain(offered)) {
    if (!failed.has(engine) && sttAvailable(engine, env)) return engine;
  }
  return "none";
}

export function ttsChain(offered: string | undefined): TtsEngine[] {
  switch (offered) {
    case "gemini-tts":
      return ["gemini-tts", "browser"];
    case "cloud-tts":
      return ["cloud-tts", "browser"];
    case "browser":
      return ["browser"];
    default:
      return [];
  }
}

export function pickTtsEngine(
  caps: VoiceCapabilities | null,
  lang: Lang,
  env: BrowserVoiceEnv,
  failed: ReadonlySet<string> = new Set(),
): TtsEngine {
  const offered = (caps ?? BROWSER_ONLY).tts[lang];
  for (const engine of ttsChain(offered)) {
    if (failed.has(engine)) continue;
    if ((engine === "gemini-tts" || engine === "cloud-tts") && env.audioPlayback) return engine;
    // Never "read" Sinhala with an English voice: only if a voice for the language exists.
    if (engine === "browser" && env.synthesisLangs.has(lang)) return engine;
  }
  return "none";
}

/** This many network failures in a row on read-aloud turn Gemini TTS off for the visit. */
export const TTS_NETWORK_STRIKES = 3;

/**
 * Whether a read-aloud failure should turn the server engine off for the visit: yes for a
 * server error (5xx, 503) or a missing endpoint, or after several network failures in a
 * row. A timeout, a busy server, bad input or a blocked autoplay (`kind` null) only fails
 * that one answer; the server has probably finished and cached the audio anyway.
 */
export function ttsFailureIsLasting(kind: string | null, networkStrikes: number): boolean {
  if (kind === "network") return networkStrikes >= TTS_NETWORK_STRIKES;
  return kind === "server" || kind === "unavailable" || kind === "not_found";
}

interface VoiceLike {
  lang: string;
}

/** The best installed speechSynthesis voice for a language (Sri Lankan first), if any. */
export function browserVoiceFor<V extends VoiceLike>(voices: readonly V[], lang: Lang): V | undefined {
  const tag = (v: V) => v.lang.toLowerCase().replace("_", "-");
  const own = voices.filter((v) => tag(v) === lang || tag(v).startsWith(`${lang}-`));
  return own.find((v) => tag(v) === `${lang}-lk`) ?? own[0];
}

export function synthesisLangsOf(voices: readonly VoiceLike[]): Set<Lang> {
  const out = new Set<Lang>();
  for (const lang of ["si", "ta", "en"] as const) if (browserVoiceFor(voices, lang)) out.add(lang);
  return out;
}

/** The read-aloud endpoint takes at most 1500 characters; cut at a sentence end if we can. */
export function clipForSpeech(text: string, max = 1500): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const head = clean.slice(0, max);
  const stop = Math.max(head.lastIndexOf(". "), head.lastIndexOf("? "), head.lastIndexOf("! "));
  return (stop > max * 0.5 ? head.slice(0, stop + 1) : head).trim();
}

/** Join Live API transcription pieces into one tidy line. */
export function joinTranscript(parts: readonly string[]): string {
  return parts.join("").replace(/\s+/g, " ").trim();
}
