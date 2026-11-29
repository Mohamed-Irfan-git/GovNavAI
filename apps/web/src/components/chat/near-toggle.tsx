"use client";

import type { GeoPoint } from "@govnav/shared";
import { LoaderCircle, MapPin } from "lucide-react";
import { useRef, useState } from "react";
import { useI18n } from "@/components/providers/i18n-provider";
import type { MessageKey } from "@/i18n/dictionaries";
import { coarseNear } from "@/lib/answer";
import { cn } from "@/lib/cn";

type Status = "off" | "locating" | "on" | "denied" | "outside" | "unsupported";

// The button keeps one label (its state is aria-pressed); what is happening is
// announced through the live note below it.
const NOTE: Partial<Record<Status, MessageKey>> = {
  locating: "answer.locating",
  on: "answer.locationHint",
  denied: "answer.locationDenied",
  outside: "answer.locationOutside",
  unsupported: "answer.locationUnsupported",
};

/**
 * Opt-in "offices near me". Off by default. When the citizen turns it on, the browser
 * asks for permission once; the position is rounded to about 1 km and kept only in
 * memory (never stored), and sent with each question so office chips sort by distance.
 */
export function NearToggle({ onChange }: { onChange: (near: GeoPoint | null) => void }) {
  const { t } = useI18n();
  const [status, setStatus] = useState<Status>("off");
  // Ignores a late position that arrives after the citizen has turned the toggle off.
  const request = useRef(0);

  const toggle = () => {
    const id = ++request.current;
    if (status === "on" || status === "locating") {
      setStatus("off");
      onChange(null);
      return;
    }
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setStatus("unsupported");
      return;
    }
    setStatus("locating");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (id !== request.current) return;
        const near = coarseNear(pos.coords.latitude, pos.coords.longitude);
        setStatus(near ? "on" : "outside");
        onChange(near);
      },
      () => {
        if (id !== request.current) return;
        setStatus("denied");
        onChange(null);
      },
      { enableHighAccuracy: false, maximumAge: 10 * 60_000, timeout: 15_000 },
    );
  };

  const active = status === "on" || status === "locating";
  const note = NOTE[status];
  return (
    <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1">
      <button
        type="button"
        onClick={toggle}
        aria-pressed={active}
        className={cn(
          "inline-flex min-h-12 items-center gap-1.5 rounded-full px-3 text-sm font-semibold ring-1",
          active ? "bg-green/10 text-green ring-green/30" : "bg-surface text-muted ring-line hover:text-ink",
        )}
      >
        {status === "locating" ? (
          <LoaderCircle aria-hidden className="size-4 animate-spin" />
        ) : (
          <MapPin aria-hidden className="size-4" />
        )}
        {t("answer.useLocation")}
      </button>
      <p className="min-w-0 flex-1 text-[0.7rem] leading-snug text-muted" aria-live="polite">
        {note ? t(note) : null}
      </p>
    </div>
  );
}
