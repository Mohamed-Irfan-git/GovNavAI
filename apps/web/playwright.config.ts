import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests against a production build (the service worker only runs there) and
 * the agent service in offline mode (no keys). Ports default away from the dev servers
 * (3000/8787) so a run never collides with them.
 *
 *   pnpm --filter @govnav/web test:e2e                 # bundled Chromium
 *   PLAYWRIGHT_CHANNEL=chrome pnpm ... test:e2e        # an installed Chrome instead
 *   E2E_REUSE=1 ...                                    # reuse servers already running
 */
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 3100);
const API_PORT = Number(process.env.E2E_API_PORT ?? 8797);
const WEB = `http://localhost:${WEB_PORT}`;
/** offline.spec's deploy proxy (stands in front of the web server, so the API must allow it). */
const PROXY_PORT = Number(process.env.E2E_PROXY_PORT ?? WEB_PORT + 2);
const API = `http://localhost:${API_PORT}`;
const reuse = Boolean(process.env.E2E_REUSE);

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: WEB,
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], channel: process.env.PLAYWRIGHT_CHANNEL || undefined } }],
  webServer: [
    {
      command: "uv run govnav-api",
      cwd: "../../services/agents",
      url: `${API}/v1/procedures`,
      env: { PORT: String(API_PORT), GOVNAV_LLM_MODE: "offline", GOVNAV_CORS_ORIGINS: `${WEB},http://localhost:${PROXY_PORT}` },
      reuseExistingServer: reuse,
      timeout: 180_000,
    },
    {
      // NEXT_PUBLIC_* is baked in at build time, so the build points the browser at this API.
      command: `pnpm build && pnpm exec next start --port ${WEB_PORT}`,
      url: WEB,
      env: { NEXT_PUBLIC_AGENT_API_URL: API, AGENT_API_URL: API },
      reuseExistingServer: reuse,
      timeout: 600_000,
    },
  ],
});
