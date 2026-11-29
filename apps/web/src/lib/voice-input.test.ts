import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api";
import { apiErrorCode, browserErrorCode } from "./voice-input";

describe("browser recogniser errors", () => {
  it("rules out only this language when it has no model for it", () => {
    expect(browserErrorCode("language-not-supported")).toEqual({ code: "lang_unsupported", scope: "language" });
  });

  it("rules the recogniser out everywhere when the browser blocks it", () => {
    expect(browserErrorCode("service-not-allowed")).toEqual({ code: "unsupported", scope: "engine" });
  });

  it("retries after a network blip instead of turning voice off", () => {
    expect(browserErrorCode("network")).toEqual({ code: "failed", scope: "none" });
    expect(browserErrorCode(undefined)).toEqual({ code: "failed", scope: "none" });
  });

  it("maps microphone problems without ruling the engine out", () => {
    expect(browserErrorCode("not-allowed").scope).toBe("none");
    expect(browserErrorCode("audio-capture").code).toBe("no_mic");
    expect(browserErrorCode("no-speech").code).toBe("no_speech");
  });
});

describe("voice service errors", () => {
  it("falls back for good only when the service can't do it", () => {
    expect(apiErrorCode(new ApiError(503, "unavailable")).scope).toBe("engine");
    expect(apiErrorCode(new ApiError(502, "server")).scope).toBe("engine");
  });

  it("retries the same engine after a timeout or a busy server", () => {
    expect(apiErrorCode(new ApiError(0, "network"))).toEqual({ code: "failed", scope: "none" });
    expect(apiErrorCode(new ApiError(429, "rate_limited"))).toEqual({ code: "busy", scope: "none" });
  });
});
