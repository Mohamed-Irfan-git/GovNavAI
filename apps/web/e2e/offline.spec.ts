import { createServer, request as httpRequest, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import { installServiceWorker, PROCEDURE, PROXY_PORT, waitForOfflineCopy } from "./helpers";

/**
 * A proxy in front of the web server that can pretend a deploy happened: once `deployed`
 * is set it serves /sw.js with a new VERSION, as the next release would.
 */
async function deployProxy(target: string, port: number) {
  const state = { deployed: false, version: "" };
  const upstream = new URL(target);
  const server: Server = createServer((req, res) => {
    const out = httpRequest(
      { host: upstream.hostname, port: upstream.port, path: req.url, method: req.method, headers: { ...req.headers, host: upstream.host, "accept-encoding": "identity" } },
      (up) => {
        if (state.deployed && req.url?.split("?")[0] === "/sw.js") {
          const chunks: Buffer[] = [];
          up.on("data", (c: Buffer) => chunks.push(c));
          up.on("end", () => {
            const body = Buffer.concat(chunks)
              .toString("utf8")
              .replace(/const VERSION = "([^"]+)";/, (_m, v: string) => {
                state.version = `${v}-next`;
                return `const VERSION = "${state.version}";`;
              });
            const headers = { ...up.headers };
            delete headers["content-length"];
            res.writeHead(up.statusCode ?? 200, headers);
            res.end(body);
          });
          return;
        }
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
      },
    );
    out.on("error", () => {
      res.writeHead(502);
      res.end();
    });
    req.pipe(out);
  });
  await new Promise<void>((resolve) => server.listen(port, "localhost", resolve));
  return { url: `http://localhost:${port}`, state, close: () => new Promise<void>((r) => server.close(() => r())) };
}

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

  test("a deploy (new worker VERSION) keeps the saved checklist and Visit pack", async ({ page, context, baseURL }) => {
    const proxy = await deployProxy(baseURL ?? "http://localhost:3100", PROXY_PORT);
    try {
      const at = (path: string) => `${proxy.url}${path}`;
      await page.goto(at("/"));
      await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
      });
      await page.reload();
      await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));

      await page.goto(at(`/procedures/${PROCEDURE}`));
      await waitForOfflineCopy(page, `/procedures/${PROCEDURE}`);
      await page.goto(at(`/visit-pack/${PROCEDURE}`));
      await expect(page.locator("img[src^='data:image/png']")).toBeVisible();
      await waitForOfflineCopy(page, `/visit-pack/${PROCEDURE}`);

      // The next release: one online visit to Home picks up the new worker.
      proxy.state.deployed = true;
      await page.goto(at("/"));
      await page.evaluate(async () => {
        const reg = await navigator.serviceWorker.getRegistration();
        await reg?.update();
      });
      await expect
        .poll(() => page.evaluate(() => caches.keys()), { timeout: 30_000, intervals: [500] })
        .toContain(`govnav-static-${proxy.state.version}`);
      // The old worker's static cache is gone, so the saved pages must not depend on it.
      await expect
        .poll(async () => (await page.evaluate(() => caches.keys())).filter((k) => k.startsWith("govnav-static-")).length, {
          timeout: 30_000,
        })
        .toBe(1);

      await context.setOffline(true);
      await page.goto(at(`/visit-pack/${PROCEDURE}`));
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.locator("img[src^='data:image/png']")).toBeVisible();
      await page.goto(at(`/procedures/${PROCEDURE}`));
      await expect(page.getByRole("checkbox").first()).toBeVisible();
    } finally {
      await context.setOffline(false);
      await proxy.close();
    }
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
