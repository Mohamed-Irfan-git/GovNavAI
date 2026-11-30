import { afterEach, describe, expect, it, vi } from "vitest";
import { messagesUrl } from "./config";

describe("messagesUrl", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("names the dictionary version, so a new build never reuses a cached old one", () => {
    vi.stubEnv("NEXT_PUBLIC_I18N_VERSION", "abc123");
    expect(messagesUrl("ta")).toBe("/i18n/ta?v=abc123");
  });

  it("falls back to the plain URL when no version was baked in", () => {
    vi.stubEnv("NEXT_PUBLIC_I18N_VERSION", "");
    expect(messagesUrl("si")).toBe("/i18n/si");
  });
});
