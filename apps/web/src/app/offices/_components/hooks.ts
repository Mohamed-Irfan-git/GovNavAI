"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

/**
 * The current time, refreshed every minute. ``null`` during server render and the first
 * client paint, so open/closed pills never cause a hydration mismatch.
 */
export function useNow(intervalMs = 60_000): Date | null {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const tick = () => setNow(new Date());
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, intervalMs);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [intervalMs]);
  return now;
}

const DESKTOP = "(min-width: 1024px)";

/** True on the two-pane desktop layout (Tailwind ``lg``). False on the server. */
export function useIsDesktop(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(DESKTOP);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia(DESKTOP).matches,
    () => false,
  );
}
