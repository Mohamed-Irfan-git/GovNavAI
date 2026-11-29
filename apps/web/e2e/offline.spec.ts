import { expect, test } from "@playwright/test";
import { installServiceWorker, PROCEDURE, waitForOfflineCopy } from "./helpers";

test.describe("offline PWA", () => {
  test("a saved checklist and Visit pack open with no connection", async ({ page, context }) => {
    await installServiceWorker(page);

    // Client-side navigation: no HTML is fetched, so the page asks the worker to save it.
    await page.goto("/procedures");
    await page.locator(`a[href="/procedures/${PROCEDURE}"]`).first().click();
    await page.waitForURL(`**/procedures/${PROCEDURE}`);
    const first = page.getByRole("checkbox").first();
    await first.click();
    await expect(first).toHaveAttribute("aria-checked", "true");
    await waitForOfflineCopy(page, `/procedures/${PROCEDURE}`);

    await page.goto(`/visit-pack/${PROCEDURE}`);
    await expect(page.locator("img[src^='data:image/png']")).toBeVisible();
    await waitForOfflineCopy(page, `/visit-pack/${PROCEDURE}`);

    await context.setOffline(true);

    await page.goto(`/procedures/${PROCEDURE}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    // Progress lives on the phone (IndexedDB), so the tick is still there.
    await expect(page.getByRole("checkbox").first()).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("status").filter({ hasText: /internet|අන්තර්ජාල|இணைய/ })).toBeVisible();

    await page.goto(`/visit-pack/${PROCEDURE}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator("img[src^='data:image/png']")).toBeVisible();

    // A page never opened before falls back to the offline page, in all three languages.
    await page.goto("/offices/district-secretariat-ratnapura");
    await expect(page.getByText("You are offline")).toBeVisible();
    await expect(page.getByText("ඔබ අන්තර්ජාලයට සම්බන්ධ වී නැත")).toBeVisible();
    await expect(page.getByText("நீங்கள் இணைய இணைப்பில் இல்லை")).toBeVisible();
    // It lists what is saved, and its links open from the cache.
    await page.locator(`a[href="/visit-pack/${PROCEDURE}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/visit-pack/${PROCEDURE}$`));
    await expect(page.locator("img[src^='data:image/png']")).toBeVisible();

    await context.setOffline(false);
  });

  test("never caches the officer console or cross-origin API calls", async ({ page }) => {
    await installServiceWorker(page);
    await page.goto(`/procedures/${PROCEDURE}`);
    await waitForOfflineCopy(page, `/procedures/${PROCEDURE}`);
    await page.goto("/officer");
    await page.waitForTimeout(2000);
    const cached = await page.evaluate(async () => {
      const urls: string[] = [];
      for (const name of await caches.keys()) {
        for (const req of await (await caches.open(name)).keys()) urls.push(req.url);
      }
      return urls;
    });
    expect(cached.some((u) => new URL(u).pathname.startsWith("/officer"))).toBe(false);
    expect(cached.every((u) => new URL(u).origin === new URL(page.url()).origin)).toBe(true);
    expect(cached.some((u) => new URL(u).pathname.startsWith("/v1/"))).toBe(false);
  });
});
