import { expect, type Page } from "@playwright/test";

export const PROCEDURE = "birth-certificate-copy";

/** Port of offline.spec's deploy proxy; playwright.config.ts lets the API accept it (CORS). */
export const PROXY_PORT = Number(process.env.E2E_PROXY_PORT ?? Number(process.env.E2E_WEB_PORT ?? 3100) + 2);

/** Waits until the service worker controls the page and has saved `path` for offline use. */
export async function waitForOfflineCopy(page: Page, path: string): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(async (p) => {
          if (!navigator.serviceWorker?.controller) return false;
          const href = new URL(p, location.origin).href;
          for (const name of await caches.keys()) {
            if (!name.startsWith("govnav-pages-")) continue;
            const keys = await (await caches.open(name)).keys();
            if (keys.some((k) => k.url === href)) return true;
          }
          return false;
        }, path),
      { timeout: 30_000, intervals: [500] },
    )
    .toBe(true);
}

/** First visit installs the worker; a reload puts the page under its control. */
export async function installServiceWorker(page: Page): Promise<void> {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
}
