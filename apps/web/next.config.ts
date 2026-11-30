import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { NextConfig } from "next";

/**
 * A hash of the dictionaries, so /i18n/<lang>?v=<hash> changes whenever the messages do and a
 * language switch after a deploy never gets the previous build's dictionary from a cache.
 */
function i18nVersion(): string {
  const dir = join(process.cwd(), "src", "i18n");
  const files = [
    ...readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => join(dir, f)),
    ...readdirSync(join(dir, "features")).filter((f) => f.endsWith(".json")).map((f) => join(dir, "features", f)),
  ].sort();
  const hash = createHash("sha256");
  for (const f of files) hash.update(f.slice(dir.length)).update(readFileSync(f));
  return hash.digest("hex").slice(0, 12);
}

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(self)" },
];

const nextConfig: NextConfig = {
  output: "standalone",
  transpilePackages: ["@govnav/shared"],
  poweredByHeader: false,
  env: { NEXT_PUBLIC_I18N_VERSION: i18nVersion() },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // The service worker must be revalidated on every load so a new VERSION is picked up.
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        ],
      },
    ];
  },
};

export default nextConfig;
