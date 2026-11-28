/**
 * Client for the voice endpoints (services/agents voice/api.py).
 *
 * Capabilities are fetched once per page load and kept in module memory. Audio is
 * sent once and never kept: the server answers `audioRetained: false`.
 */
import type { LiveTokenResponse, TranscribeResponse, VoiceCapabilities } from "@govnav/shared";
import type { Lang } from "@/i18n/dictionaries";
import { agentUrl, ApiError } from "@/lib/api";
import { BROWSER_ONLY } from "@/lib/voice-engine";

function kindOf(status: number): ApiError["kind"] {
  if (status === 429) return "rate_limited";
  if (status === 404) return "not_found";
  if (status === 503) return "unavailable";
  if (status === 413 || status === 415 || status === 422 || status === 400) return "bad_input";
  return "server";
}

async function call(path: string, init: RequestInit & { timeoutMs?: number }): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 30_000);
  const outer = init.signal;
  const onAbort = () => controller.abort();
  outer?.addEventListener("abort", onAbort);
  try {
    const res = await fetch(agentUrl(path), { ...init, signal: controller.signal });
    if (!res.ok) throw new ApiError(res.status, kindOf(res.status));
    return res;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(0, "network");
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", onAbort);
  }
}

// ---- capabilities (module cache) ---------------------------------------------------

let caps: VoiceCapabilities | null = null;
let capsPromise: Promise<VoiceCapabilities> | null = null;
const listeners = new Set<() => void>();

export function subscribeCapabilities(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The capabilities loaded so far, or null while the first fetch is in flight. */
export function capabilitiesSnapshot(): VoiceCapabilities | null {
  return caps;
}

/** Fetch once; any failure means "use the browser's own engines" for this page load. */
export function loadCapabilities(): Promise<VoiceCapabilities> {
  if (!capsPromise) {
    capsPromise = call("/v1/voice/capabilities", { method: "GET", timeoutMs: 8_000 })
      .then((res) => res.json() as Promise<VoiceCapabilities>)
      .catch(() => BROWSER_ONLY)
      .then((value) => {
        caps = value;
        for (const fn of listeners) fn();
        return value;
      });
  }
  return capsPromise;
}

/** Test hook. */
export function resetCapabilitiesCache(): void {
  caps = null;
  capsPromise = null;
}

// ---- calls -------------------------------------------------------------------------

export const voiceApi = {
  /** One recorded clip -> text for the citizen to check. */
  async transcribe(clip: Blob, language: Lang, signal?: AbortSignal): Promise<TranscribeResponse> {
    const body = new FormData();
    body.append("audio", clip, "clip");
    body.append("language", language);
    const res = await call("/v1/voice/transcribe", { method: "POST", body, signal, timeoutMs: 45_000 });
    return (await res.json()) as TranscribeResponse;
  },

  /** A single-use, short-lived Gemini Live token (never stored). */
  async liveToken(language: Lang, signal?: AbortSignal): Promise<LiveTokenResponse> {
    const res = await call("/v1/voice/live-token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ language }),
      signal,
      timeoutMs: 10_000,
    });
    return (await res.json()) as LiveTokenResponse;
  },

  /** Read-aloud audio as a WAV blob. */
  async tts(text: string, language: Lang, signal?: AbortSignal): Promise<Blob> {
    const res = await call("/v1/voice/tts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, language }),
      signal,
      timeoutMs: 45_000,
    });
    return res.blob();
  },
};
