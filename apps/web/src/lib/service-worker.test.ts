import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Vitest runs from apps/web (pnpm --filter @govnav/web test).
const sw = readFileSync(join(process.cwd(), "public", "sw.js"), "utf8");

describe("service worker", () => {
  it("has a cache version to bump on deploy", () => {
    expect(sw).toMatch(/const VERSION = "\d{4}-\d{2}-\d{2}\.\d+";/);
  });

  it("precaches the offline page and the three language files", () => {
    for (const url of ["/offline", "/i18n/si", "/i18n/ta", "/i18n/en"]) expect(sw).toContain(`"${url}"`);
  });

  it("keeps saved pages in a cache whose name does not change with VERSION", () => {
    const line = sw.match(/const PAGE_CACHE = (.+);/)?.[1] ?? "";
    expect(line).not.toContain("VERSION");
    expect(sw).toContain("refreshSavedPages");
  });

  it("asks the network first for language files and keeps one copy per language", () => {
    expect(sw).toMatch(/if \(isMessages\(url\)\) \{\s+event\.respondWith\(networkFirstMessages/);
    expect(sw).toContain('key.search = "";');
  });

  it("leaves non-GET, other origins, the officer console and RSC payloads alone", () => {
    expect(sw).toContain('if (request.method !== "GET") return;');
    expect(sw).toContain("if (url.origin !== self.location.origin) return;");
    expect(sw).toMatch(/if \(isOfficer\(url\.pathname\)/);
    expect(sw).toContain('request.headers.get("rsc") === "1"');
  });
});
