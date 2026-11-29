import { afterEach, describe, expect, it, vi } from "vitest";
import { capabilitiesSnapshot, loadCapabilities, resetCapabilitiesCache } from "./voice-api";
import { BROWSER_ONLY } from "./voice-engine";

afterEach(() => {
  vi.unstubAllGlobals();
  resetCapabilitiesCache();
});

describe("voice capabilities cache", () => {
  it("fetches once and keeps the answer in memory", async () => {
    const caps = { stt: { si: "gemini-live" }, tts: { si: "gemini-tts" }, mode: "gemini", maxClipSeconds: 30 };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(caps), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const [a, b] = await Promise.all([loadCapabilities(), loadCapabilities()]);
    await loadCapabilities();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(a).toEqual(caps);
    expect(b).toBe(a);
    expect(capabilitiesSnapshot()).toEqual(caps);
  });

  it("falls back to the browser's engines when the service is down", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("offline");
      }),
    );
    expect(await loadCapabilities()).toEqual(BROWSER_ONLY);
  });

  it("treats an error status as browser-only too", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })));
    expect(await loadCapabilities()).toEqual(BROWSER_ONLY);
  });
});
