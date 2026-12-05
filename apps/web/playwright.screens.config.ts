import { defineConfig } from "@playwright/test";

/**
 * README screenshots (`pnpm screenshots`), taken from a running GovNavAI: the live
 * deployment by default, so answers come from Gemini and the map from Google Maps.
 *
 *   SCREENS_BASE_URL=http://localhost:3000 pnpm screenshots   # a local run instead
 *
 * Images are written to docs/screenshots/. Only synthetic data is typed in.
 */
export default defineConfig({
  testDir: "./e2e-screens",
  testMatch: "*.screens.ts",
  timeout: 300_000,
  expect: { timeout: 60_000 },
  workers: 1,
  reporter: "list",
  use: {
    baseURL: process.env.SCREENS_BASE_URL ?? "https://govnav-web-c2mih2zoqq-el.a.run.app",
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    locale: "en-GB",
    timezoneId: "Asia/Colombo",
  },
});
