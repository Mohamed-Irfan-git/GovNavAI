/*
 * GovNavAI service worker (hand-written, no build plugin).
 *
 * Goal: a citizen who opened a checklist or a Visit pack once can open it again with no
 * connection, and repeat visits on 3G load from the device.
 *
 * - Precache: the offline page, the three language files, icons and brand images.
 * - Static assets (/_next/static, fonts, images, /i18n): stale-while-revalidate.
 * - Citizen pages (GET navigations): network first with a short timeout, then the cached
 *   copy, then the offline page. Pages carry the language and text-size cookies, so a
 *   cached copy is used only when the network is slow or gone, never instead of a
 *   fresh page in the language the citizen just picked.
 * - Never cached: anything that is not GET, other origins (the agent API, /v1/*, Google),
 *   the officer console, React Server Component payloads, requests with credentials
 *   headers, and responses marked no-store or private. Personal data lives in the
 *   browser's IndexedDB, not in this cache.
 *
 * Bump VERSION on every deploy that changes this file or the precache list: the new
 * worker installs beside the old one and deletes the old caches when it activates.
 */
const VERSION = "2026-11-29.1";
const STATIC_CACHE = `govnav-static-${VERSION}`;
const PAGE_CACHE = `govnav-pages-${VERSION}`;
const OFFLINE_URL = "/offline";
const PAGE_TIMEOUT_MS = 4000;
const MAX_PAGES = 60;

const PRECACHE = [
  OFFLINE_URL,
  "/manifest.webmanifest",
  "/i18n/si",
  "/i18n/ta",
  "/i18n/en",
  "/icon-192.png",
  "/icon-512.png",
  "/brand/mark.png",
  "/brand/wordmark.webp",
  "/brand/liyapata.svg",
];

/**
 * Pages worth an extra download after a client-side navigation (which fetches no HTML), so
 * they open offline later. Pages loaded in full are kept whatever their path.
 */
const OFFLINE_PAGES = [/^\/$/, /^\/procedures\/[a-z0-9-]+$/, /^\/visit-pack\/[a-z0-9-]+$/, /^\/requests$/, /^\/profile$/];

function wantsOffline(url) {
  return !url.search && OFFLINE_PAGES.some((re) => re.test(url.pathname));
}

function isOfficer(path) {
  return path === "/officer" || path.startsWith("/officer/");
}

function isStaticAsset(url) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname === "/_next/image" ||
    url.pathname.startsWith("/i18n/") ||
    url.pathname.startsWith("/brand/") ||
    url.pathname.startsWith("/pdfjs/") ||
    /\.(?:png|webp|svg|ico|woff2?|css|js)$/.test(url.pathname)
  );
}

function cacheable(response) {
  if (!response || !response.ok || response.type !== "basic") return false;
  const cc = response.headers.get("cache-control") || "";
  return !/no-store|private/i.test(cc);
}

async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i += 1) await cache.delete(keys[i]);
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(STATIC_CACHE);
      // One failed URL must not block the whole install on a flaky connection.
      await Promise.all(PRECACHE.map((u) => cache.add(new Request(u, { cache: "reload" })).catch(() => undefined)));
      // The offline page must also have its scripts and styles.
      const offline = await cache.match(OFFLINE_URL);
      if (offline) await cacheAssetsOf(await offline.text(), cache).catch(() => undefined);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([STATIC_CACHE, PAGE_CACHE]);
      for (const key of await caches.keys()) {
        if (key.startsWith("govnav-") && !keep.has(key)) await caches.delete(key);
      }
      if (self.registration.navigationPreload) await self.registration.navigationPreload.enable().catch(() => undefined);
      await self.clients.claim();
    })(),
  );
});

function staleWhileRevalidate(event, request) {
  return caches.open(STATIC_CACHE).then(async (cache) => {
    const cached = await cache.match(request);
    const network = fetch(request)
      .then((res) => {
        if (cacheable(res)) cache.put(request, res.clone()).catch(() => undefined);
        return res;
      })
      .catch(() => undefined);
    if (cached) {
      event.waitUntil(network);
      return cached;
    }
    return (await network) || Response.error();
  });
}

/**
 * Next marks every server-rendered page no-store, but citizen pages hold no personal data
 * (that stays in IndexedDB), only public procedure and office facts: they may be kept.
 */
function pageCacheable(response) {
  return Boolean(response && response.ok && response.type === "basic" && !response.redirected);
}

async function savePage(request, response) {
  if (!pageCacheable(response)) return;
  const cache = await caches.open(PAGE_CACHE);
  await cache.put(request.url.split("#")[0], response);
  await trim(PAGE_CACHE, MAX_PAGES);
}

function networkFirstPage(event) {
  const { request } = event;
  return (async () => {
    const network = (async () => {
      const preloaded = await event.preloadResponse;
      const res = preloaded || (await fetch(request));
      if (pageCacheable(res)) event.waitUntil(savePage(request, res.clone()));
      return res;
    })();
    const timeout = new Promise((resolve) => setTimeout(() => resolve(null), PAGE_TIMEOUT_MS));
    try {
      const first = await Promise.race([network.catch(() => null), timeout]);
      if (first) return first;
    } catch {
      // fall through to the cache
    }
    const cached = await caches.match(request.url.split("#")[0], { cacheName: PAGE_CACHE });
    if (cached) return cached;
    // Slow but still online: wait for the network after all.
    const late = await network.catch(() => null);
    if (late) return late;
    return (await caches.match(OFFLINE_URL, { cacheName: STATIC_CACHE })) || Response.error();
  })();
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (isOfficer(url.pathname) || url.pathname === "/sw.js") return;
  if (request.headers.has("authorization") || request.headers.has("x-officer-token")) return;
  // React Server Component payloads: let them fail offline, Next then loads the full page.
  if (request.headers.get("rsc") === "1" || url.searchParams.has("_rsc")) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirstPage(event));
    return;
  }
  if (isStaticAsset(url)) event.respondWith(staleWhileRevalidate(event, request));
});

/** Caches the /_next/static files a page's HTML refers to (scripts, styles, fonts). */
async function cacheAssetsOf(html, cache) {
  const found = new Set(html.match(/\/_next\/static\/[^"'\\\s)]+/g) || []);
  for (const path of found) {
    const href = new URL(path, self.location.origin).href;
    if (await cache.match(href)) continue;
    const res = await fetch(href).catch(() => null);
    if (cacheable(res)) await cache.put(href, res);
  }
}

/**
 * The page asks to keep the URLs it used: on the first visit (before this worker took
 * control) and after client-side navigations, which fetch no HTML.
 */
self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || data.type !== "govnav:cache" || !Array.isArray(data.urls)) return;
  event.waitUntil(
    (async () => {
      const staticCache = await caches.open(STATIC_CACHE);
      for (const raw of data.urls.slice(0, 200)) {
        let url;
        try {
          url = new URL(raw, self.location.origin);
        } catch {
          continue;
        }
        if (url.origin !== self.location.origin || isOfficer(url.pathname)) continue;
        if (isStaticAsset(url)) {
          if (!(await staticCache.match(url.href))) {
            const res = await fetch(url.href).catch(() => null);
            if (cacheable(res)) await staticCache.put(url.href, res);
          }
        } else if (wantsOffline(url)) {
          const req = new Request(url.href, { credentials: "same-origin" });
          const res = await fetch(req).catch(() => null);
          if (!pageCacheable(res)) continue;
          // A client-side navigation may not have loaded every script this page's HTML
          // asks for (the shared ones came with an earlier page): keep those too.
          const html = await res.clone().text();
          await savePage(req, res);
          await cacheAssetsOf(html, staticCache);
        }
      }
    })(),
  );
});
