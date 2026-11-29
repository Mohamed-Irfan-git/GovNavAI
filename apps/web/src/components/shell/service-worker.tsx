"use client";

import { WifiOff } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useI18n } from "@/components/providers/i18n-provider";

/** Same-origin scripts, styles, fonts and images this page has loaded so far. */
function loadedAssets(): string[] {
  try {
    return performance
      .getEntriesByType("resource")
      .map((e) => e.name)
      .filter((u) => u.startsWith(window.location.origin) && !u.includes("/officer"));
  } catch {
    return [];
  }
}

function postToWorker(urls: string[]): void {
  void navigator.serviceWorker.ready
    .then((reg) => reg.active?.postMessage({ type: "govnav:cache", urls }))
    .catch(() => undefined);
}

function subscribeOnline(fn: () => void): () => void {
  window.addEventListener("online", fn);
  window.addEventListener("offline", fn);
  return () => {
    window.removeEventListener("online", fn);
    window.removeEventListener("offline", fn);
  };
}

/**
 * Registers /sw.js (production only) and asks it to keep the pages a citizen opens, so a
 * checklist or Visit pack opened once also opens with no connection. Client-side
 * navigations fetch no HTML, so each new page's URL is sent to the worker to save.
 * Also shows a small notice while the phone is offline.
 */
export function ServiceWorker() {
  const { t } = useI18n();
  const pathname = usePathname();
  const [ready, setReady] = useState(false);
  const online = useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );

  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker
      .register("/sw.js", { scope: "/" })
      .then(() => setReady(true))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!ready || pathname.startsWith("/officer")) return;
    // Wait for the page's own requests to settle before adding more on a slow line.
    const id = window.setTimeout(() => postToWorker([window.location.pathname, ...loadedAssets()]), 1500);
    return () => window.clearTimeout(id);
  }, [ready, pathname]);

  if (online) return null;
  return (
    <p role="status" className="flex items-center gap-2 bg-ink px-4 py-2 text-sm font-semibold text-white print:hidden">
      <WifiOff aria-hidden className="size-4 shrink-0" />
      {t("offline.banner")}
    </p>
  );
}
