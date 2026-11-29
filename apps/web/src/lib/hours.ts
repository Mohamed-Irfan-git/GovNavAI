import type { OpeningHours } from "@govnav/shared";

/** Office hours are Sri Lanka time (UTC+05:30, no DST). */
const SL_OFFSET_MIN = 330;

export interface HoursRow {
  days: number[]; // 0 = Monday … 6 = Sunday
  open: string;
  close: string;
}

/** Merge entries with identical times so "Mon, Tue, Wed, Thu, Fri" becomes one row. */
export function groupHours(hours: OpeningHours[]): HoursRow[] {
  const byTime = new Map<string, Set<number>>();
  for (const h of hours) {
    const key = `${h.open}-${h.close}`;
    const set = byTime.get(key) ?? new Set<number>();
    h.days.forEach((d) => set.add(d));
    byTime.set(key, set);
  }
  return [...byTime.entries()]
    .map(([key, days]) => {
      const [open, close] = key.split("-") as [string, string];
      return { days: [...days].sort((a, b) => a - b), open, close };
    })
    .sort((a, b) => (a.days[0] ?? 0) - (b.days[0] ?? 0));
}

/** "Mon–Fri" for consecutive days, "Tue, Thu" otherwise. */
export function formatDays(days: number[], dayName: (d: number) => string): string {
  if (days.length > 2 && days.every((d, i) => i === 0 || d === (days[i - 1] ?? -2) + 1)) {
    return `${dayName(days[0]!)}–${dayName(days[days.length - 1]!)}`;
  }
  return days.map(dayName).join(", ");
}

/** Sri Lanka weekday (0 = Monday) and minutes since midnight for an instant. */
export function slClock(now: Date): { day: number; minutes: number } {
  const t = new Date(now.getTime() + SL_OFFSET_MIN * 60_000);
  return { day: (t.getUTCDay() + 6) % 7, minutes: t.getUTCHours() * 60 + t.getUTCMinutes() };
}

const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

export function isOpenNow(hours: OpeningHours[], now: Date = new Date()): boolean {
  const { day, minutes } = slClock(now);
  return hours.some((h) => h.days.includes(day) && minutes >= toMin(h.open) && minutes < toMin(h.close));
}

/** When the office next opens: Sri Lanka weekday, "HH:MM", and how many days from today (0 = later today). */
export interface NextOpening {
  day: number;
  time: string;
  inDays: number;
}

export type OpenState =
  | { kind: "open"; closes: string }
  | { kind: "closed"; opens: NextOpening | null }
  | { kind: "unknown" };

/**
 * Open/closed right now in Sri Lanka time, with the next change ("closes 16:15",
 * "opens Mon 08:30"). An office with no published hours is "unknown", never "closed".
 */
export function openState(hours: OpeningHours[], now: Date = new Date()): OpenState {
  if (hours.length === 0) return { kind: "unknown" };
  const { day, minutes } = slClock(now);
  const current = hours
    .filter((h) => h.days.includes(day) && minutes >= toMin(h.open) && minutes < toMin(h.close))
    .sort((a, b) => toMin(b.close) - toMin(a.close))[0];
  if (current) return { kind: "open", closes: current.close };

  for (let inDays = 0; inDays <= 7; inDays++) {
    const d = (day + inDays) % 7;
    const opens = hours
      .filter((h) => h.days.includes(d) && (inDays > 0 || toMin(h.open) > minutes))
      .map((h) => h.open)
      .sort((a, b) => toMin(a) - toMin(b))[0];
    if (opens) return { kind: "closed", opens: { day: d, time: opens, inDays } };
  }
  return { kind: "closed", opens: null };
}

/** "HH:MM" in Sri Lanka time for an ISO instant (e.g. when the queue status was set). */
export function slTime(iso: string): string | null {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  const t = new Date(ms + SL_OFFSET_MIN * 60_000);
  return `${String(t.getUTCHours()).padStart(2, "0")}:${String(t.getUTCMinutes()).padStart(2, "0")}`;
}
