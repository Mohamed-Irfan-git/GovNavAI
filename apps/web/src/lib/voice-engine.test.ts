import type { VoiceCapabilities } from "@govnav/shared";
import { describe, expect, it } from "vitest";
import type { Lang } from "@/i18n/dictionaries";
import {
  BROWSER_ONLY,
  browserVoiceFor,
  clipForSpeech,
  failedFor,
  joinTranscript,
  pickSttEngine,
  pickTtsEngine,
  synthesisLangsOf,
  TTS_NETWORK_STRIKES,
  ttsFailureIsLasting,
  withFailure,
  type BrowserVoiceEnv,
} from "./voice-engine";

const GEMINI: VoiceCapabilities = {
  stt: { si: "gemini-live", ta: "gemini-live", en: "gemini-live" },
  tts: { si: "gemini-tts", ta: "gemini-tts", en: "gemini-tts" },
  mode: "gemini",
  maxClipSeconds: 30,
};

function env(patch: Partial<BrowserVoiceEnv> = {}): BrowserVoiceEnv {
  return {
    getUserMedia: true,
    audioWorklet: true,
    mediaRecorder: true,
    webSpeech: true,
    audioPlayback: true,
    synthesisLangs: new Set<Lang>(["en"]),
    ...patch,
  };
}

describe("pickSttEngine", () => {
  it("uses Gemini Live when the server and the browser both can", () => {
    expect(pickSttEngine(GEMINI, "si", env())).toBe("gemini-live");
  });

  it("falls back to a recorded clip without AudioWorklet, then to Web Speech", () => {
    expect(pickSttEngine(GEMINI, "ta", env({ audioWorklet: false }))).toBe("gemini-audio");
    expect(pickSttEngine(GEMINI, "ta", env({ audioWorklet: false, mediaRecorder: false }))).toBe("browser");
  });

  it("skips engines that failed this visit", () => {
    expect(pickSttEngine(GEMINI, "si", env(), new Set(["gemini-live"]))).toBe("gemini-audio");
    expect(pickSttEngine(GEMINI, "si", env(), new Set(["gemini-live", "gemini-audio"]))).toBe("browser");
  });

  it("uses only the browser offline, or when capabilities are unknown", () => {
    expect(pickSttEngine(BROWSER_ONLY, "si", env())).toBe("browser");
    expect(pickSttEngine(null, "en", env())).toBe("browser");
    expect(pickSttEngine(null, "en", env({ webSpeech: false }))).toBe("none");
  });

  it("needs a microphone API for the Gemini engines", () => {
    expect(pickSttEngine(GEMINI, "si", env({ getUserMedia: false }))).toBe("browser");
    expect(pickSttEngine(GEMINI, "si", env({ getUserMedia: false, webSpeech: false }))).toBe("none");
  });

  it("respects a per-language engine and 'none'", () => {
    const caps: VoiceCapabilities = { ...GEMINI, stt: { si: "gemini-audio", ta: "none", en: "browser" } };
    expect(pickSttEngine(caps, "si", env())).toBe("gemini-audio");
    expect(pickSttEngine(caps, "ta", env())).toBe("none");
    expect(pickSttEngine(caps, "en", env())).toBe("browser");
  });
});

describe("pickTtsEngine", () => {
  it("uses Gemini TTS when offered and audio can play", () => {
    expect(pickTtsEngine(GEMINI, "si", env())).toBe("gemini-tts");
    expect(pickTtsEngine({ ...GEMINI, tts: { ta: "cloud-tts" } }, "ta", env())).toBe("cloud-tts");
  });

  it("falls back to the browser only if a voice for that language exists", () => {
    expect(pickTtsEngine(GEMINI, "en", env(), new Set(["gemini-tts"]))).toBe("browser");
    expect(pickTtsEngine(GEMINI, "si", env(), new Set(["gemini-tts"]))).toBe("none");
    expect(pickTtsEngine(GEMINI, "si", env({ audioPlayback: false }))).toBe("none");
  });

  it("offline: hides read-aloud for languages without an installed voice", () => {
    expect(pickTtsEngine(BROWSER_ONLY, "en", env())).toBe("browser");
    expect(pickTtsEngine(BROWSER_ONLY, "si", env())).toBe("none");
    expect(pickTtsEngine(BROWSER_ONLY, "si", env({ synthesisLangs: new Set<Lang>(["si"]) }))).toBe("browser");
  });
});

describe("browser voices", () => {
  const voices = [
    { lang: "en-US", name: "US" },
    { lang: "en-LK", name: "Sri Lanka" },
    { lang: "ta_IN", name: "Tamil" },
    { lang: "sk-SK", name: "Slovak" },
  ];

  it("prefers a Sri Lankan voice and never matches another language by prefix", () => {
    expect(browserVoiceFor(voices, "en")?.name).toBe("Sri Lanka");
    expect(browserVoiceFor(voices, "ta")?.name).toBe("Tamil");
    expect(browserVoiceFor(voices, "si")).toBeUndefined();
  });

  it("lists the languages that have a voice", () => {
    expect([...synthesisLangsOf(voices)].sort()).toEqual(["en", "ta"]);
  });
});

describe("text helpers", () => {
  it("keeps short text and cuts long text at a sentence end", () => {
    expect(clipForSpeech("  Hello\n world. ")).toBe("Hello world.");
    const long = `${"a".repeat(1000)}. ${"b".repeat(800)}`;
    const clipped = clipForSpeech(long);
    expect(clipped.length).toBeLessThanOrEqual(1500);
    expect(clipped.endsWith(".")).toBe(true);
  });

  it("joins Live transcription pieces", () => {
    expect(joinTranscript(["මට ", "income ", " certificate", " එකක් ඕන"])).toBe("මට income certificate එකක් ඕන");
  });
});

describe("remembered failures", () => {
  const offline = BROWSER_ONLY;

  it("a per-language failure leaves the other languages working", () => {
    const failed = withFailure(new Set(), "browser", "si", "language");
    expect(pickSttEngine(offline, "si", env(), failedFor(failed, "si"))).toBe("none");
    expect(pickSttEngine(offline, "en", env(), failedFor(failed, "en"))).toBe("browser");
    expect(pickSttEngine(offline, "ta", env(), failedFor(failed, "ta"))).toBe("browser");
    // Not ruled out everywhere, so the UI can say "not for this language".
    expect(pickSttEngine(offline, "si", env(), failedFor(failed, "*"))).toBe("browser");
  });

  it("an engine-wide failure rules the engine out in every language", () => {
    const failed = withFailure(new Set(), "gemini-live", "ta", "engine");
    for (const lang of ["si", "ta", "en"] as const) {
      expect(pickSttEngine(GEMINI, lang, env(), failedFor(failed, lang))).toBe("gemini-audio");
    }
  });

  it("a one-off failure (a network blip) is not remembered", () => {
    const start = new Set<string>();
    expect(withFailure(start, "browser", "si", "none")).toBe(start);
    expect(pickSttEngine(offline, "si", env(), failedFor(withFailure(start, "browser", "si", "none"), "si"))).toBe(
      "browser",
    );
  });
});

describe("read-aloud failures", () => {
  it("turns the server engine off only for lasting failures", () => {
    expect(ttsFailureIsLasting("server", 0)).toBe(true);
    expect(ttsFailureIsLasting("unavailable", 0)).toBe(true);
    expect(ttsFailureIsLasting("not_found", 0)).toBe(true);
    expect(ttsFailureIsLasting("rate_limited", 0)).toBe(false);
    expect(ttsFailureIsLasting("bad_input", 0)).toBe(false);
    expect(ttsFailureIsLasting(null, 0)).toBe(false);
  });

  it("forgives a few timeouts or network errors before giving up", () => {
    expect(ttsFailureIsLasting("network", 1)).toBe(false);
    expect(ttsFailureIsLasting("network", TTS_NETWORK_STRIKES - 1)).toBe(false);
    expect(ttsFailureIsLasting("network", TTS_NETWORK_STRIKES)).toBe(true);
  });
});
