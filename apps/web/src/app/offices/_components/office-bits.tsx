"use client";

import type { Office, OpeningHours } from "@govnav/shared";
import { CircleAlert, Clock, Users } from "lucide-react";
import { useI18n } from "@/components/providers/i18n-provider";
import { cn } from "@/lib/cn";
import { openState, slTime, type OpenState } from "@/lib/hours";

type T = ReturnType<typeof useI18n>["t"];

const dayName = (t: T, d: number) => t(`hours.d${d}` as never);

/** "Closes 16:15", "Opens tomorrow 08:30", "Opens Mon 08:30" or "Hours not published". */
export function nextChangeText(state: OpenState, t: T): string {
  if (state.kind === "unknown") return t("offices.hoursUnknown");
  if (state.kind === "open") return t("offices.closesAt", { time: state.closes });
  const o = state.opens;
  if (!o) return t("offices.hoursUnknown");
  if (o.inDays === 0) return t("offices.opensToday", { time: o.time });
  if (o.inDays === 1) return t("offices.opensTomorrow", { time: o.time });
  return t("offices.opensOn", { day: dayName(t, o.day), time: o.time });
}

export function TypeBadge({ type, className }: { type: Office["type"]; className?: string }) {
  const { t } = useI18n();
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full bg-primary/8 px-2 py-0.5 text-xs font-bold text-primary",
        className,
      )}
    >
      {t(`offices.type.${type}`)}
    </span>
  );
}

/** Open/Closed pill from the curated hours (Sri Lanka time) plus the next change. */
export function OpenStatus({ hours, now }: { hours: OpeningHours[]; now: Date | null }) {
  const { t } = useI18n();
  // Before the first client tick we don't know the time yet: keep the space, say nothing.
  if (!now) return <span className="inline-block h-6 w-20" aria-hidden />;
  const state = openState(hours, now);
  const open = state.kind === "open";
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 text-sm">
      {state.kind !== "unknown" && (
        <span
          className={cn(
            "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold",
            open ? "bg-green text-white" : "bg-surface-2 text-ink ring-1 ring-line",
          )}
        >
          <Clock aria-hidden className="size-3" />
          {open ? t("common.open") : t("common.closed")}
        </span>
      )}
      <span className="text-muted">{nextChangeText(state, t)}</span>
    </span>
  );
}

/** Saffron "Busy" pill, only while the counter says so (an expired busy reads as normal). */
export function BusyPill({ office }: { office: Pick<Office, "queueStatus" | "queueUpdatedAt"> }) {
  const { t } = useI18n();
  if (office.queueStatus !== "busy") return null;
  const time = office.queueUpdatedAt ? slTime(office.queueUpdatedAt) : null;
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-saffron/15 px-2 py-0.5 text-xs font-bold text-saffron-ink ring-1 ring-saffron/30">
      <Users aria-hidden className="size-3" />
      {t("common.busy")}
      {time && <span className="font-semibold">· {t("offices.busyUpdated", { time })}</span>}
    </span>
  );
}

export function DemoLabel() {
  const { t } = useI18n();
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-saffron/12 px-1.5 py-0.5 text-xs font-semibold text-saffron-ink">
      <CircleAlert aria-hidden className="size-3" />
      {t("chat.sampleData")}
    </span>
  );
}
