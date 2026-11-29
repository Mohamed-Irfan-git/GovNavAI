/**
 * Insights: pure helpers for the officer dashboard and the citizen's anonymous
 * "How did your visit go?" report. No chart library: bars and the sparkline are
 * plain HTML/SVG driven by the math below (unit-tested in insights.test.ts).
 */
import type { CitizenRequest, CountRow, FirstVisitReason, InsightsSummary, VisitFeedback } from "@govnav/shared";
import { agentUrl, ApiError } from "@/lib/api";

export type { CountRow, FirstVisitReason, InsightsSummary, VisitFeedback };

export const INSIGHT_WINDOWS = [7, 30, 90] as const;
export type InsightWindow = (typeof INSIGHT_WINDOWS)[number];

export const FIRST_VISIT_REASONS: readonly FirstVisitReason[] = [
  "missing_document",
  "wrong_office",
  "wrong_form",
  "office_closed",
  "other",
];

export function insightsPath(days: InsightWindow): string {
  return `/v1/officer/insights?days=${days}`;
}

/** Whole-number percentage, or null when there is nothing to divide by. */
export function percent(part: number, whole: number): number | null {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return null;
  return Math.round((Math.max(0, part) / whole) * 100);
}

/**
 * Percentages that add up to exactly 100 (largest remainder), for legends of a
 * stacked bar. All zeros when the total is zero.
 */
export function roundedShares(counts: readonly number[]): number[] {
  const safe = counts.map((c) => (Number.isFinite(c) && c > 0 ? c : 0));
  const total = safe.reduce((a, b) => a + b, 0);
  if (total === 0) return safe.map(() => 0);
  const raw = safe.map((c) => (c / total) * 100);
  const floors = raw.map(Math.floor);
  let left = 100 - floors.reduce((a, b) => a + b, 0);
  const order = raw
    .map((r, i) => ({ i, rem: r - Math.floor(r) }))
    .sort((a, b) => b.rem - a.rem || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    floors[i] = (floors[i] ?? 0) + 1;
    left -= 1;
  }
  return floors;
}

export interface Segment {
  key: string;
  count: number;
  /** 0..1 share of the total. */
  share: number;
  /** 0..1 start position of this segment along the bar. */
  offset: number;
  /** Whole percent for labels; the list sums to 100. */
  pct: number;
}

/** Segments of a stacked bar, in the given order (zero-count rows keep their slot). */
export function stackSegments(rows: readonly CountRow[]): Segment[] {
  const total = rows.reduce((a, r) => a + Math.max(0, r.count), 0);
  const pcts = roundedShares(rows.map((r) => r.count));
  let offset = 0;
  return rows.map((r, i) => {
    const share = total > 0 ? Math.max(0, r.count) / total : 0;
    const seg = { key: r.key, count: r.count, share, offset, pct: pcts[i] ?? 0 };
    offset += share;
    return seg;
  });
}

/** Bar lengths (0..1) relative to the largest row; a non-zero row is never shorter than `min`. */
export function barFractions(rows: readonly CountRow[], min = 0.02): number[] {
  const max = rows.reduce((m, r) => Math.max(m, r.count), 0);
  if (max <= 0) return rows.map(() => 0);
  return rows.map((r) => (r.count > 0 ? Math.max(min, r.count / max) : 0));
}

export interface ChartBox {
  width: number;
  height: number;
  pad: number;
}

/** SVG polyline points for a series on a shared y-scale (`max`), left to right. */
export function sparklinePoints(values: readonly number[], max: number, box: ChartBox): string {
  if (values.length === 0) return "";
  const { width, height, pad } = box;
  const innerW = width - pad * 2;
  const innerH = height - pad * 2;
  const step = values.length > 1 ? innerW / (values.length - 1) : 0;
  const top = max > 0 ? max : 1;
  return values
    .map((v, i) => {
      const x = values.length > 1 ? pad + i * step : width / 2;
      const y = pad + innerH - (Math.max(0, Math.min(v, top)) / top) * innerH;
      return `${round1(x)},${round1(y)}`;
    })
    .join(" ");
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** "2026-11-25" (a Sri Lanka calendar date) in the UI locale, without a timezone shift. */
export function formatDay(isoDate: string, locale: string, opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" }): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  return new Intl.DateTimeFormat(locale, { ...opts, timeZone: "UTC" }).format(d);
}

export const LOCALES = { si: "si-LK", ta: "ta-LK", en: "en-LK" } as const;

// ---------------------------------------------------------------------------
// Citizen side: "How did your visit go?"
// ---------------------------------------------------------------------------

/** Ask about the visit once the citizen got as far as the checklist, a filled form or a Visit pack. */
export function shouldAskOutcome(r: CitizenRequest, hasVisitPack = false): boolean {
  if (r.outcome && r.outcome !== "unknown") return false;
  const reached = r.status === "checklist" || r.status === "form_ready" || r.status === "visited";
  return reached || Boolean(r.visitPackCode) || hasVisitPack;
}

/** Checklist progress: ticked documents out of the procedure's documents (or those touched, if unknown). */
export function checklistProgress(r: CitizenRequest, documentCount?: number): { done: number; total: number } {
  const values = Object.values(r.checklist ?? {});
  const done = values.filter(Boolean).length;
  return { done, total: Math.max(documentCount ?? 0, values.length, done) };
}

const DISMISS_KEY = "govnav-visit-ask-dismissed";

/** "Not yet": hide the question for this browser session only (ids never leave the device). */
export function dismissedThisSession(): Set<string> {
  try {
    const raw = sessionStorage.getItem(DISMISS_KEY);
    const ids: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function dismissForSession(id: string): void {
  try {
    const ids = dismissedThisSession();
    ids.add(id);
    sessionStorage.setItem(DISMISS_KEY, JSON.stringify([...ids]));
  } catch {
    /* private mode: the question simply comes back next time */
  }
}

/**
 * Anonymous first-visit report: procedure, outcome, reason and language only.
 * No request, device or session id is sent (the API rejects extra keys).
 */
export async function sendVisitFeedback(body: VisitFeedback): Promise<void> {
  const payload: VisitFeedback = {
    procedureId: body.procedureId,
    success: body.success,
    reason: body.success ? null : (body.reason ?? null),
    language: body.language,
  };
  let res: Response;
  try {
    res = await fetch(agentUrl("/v1/feedback/visit"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new ApiError(0, "network");
  }
  if (res.status === 429) throw new ApiError(429, "rate_limited");
  if (res.status === 404) throw new ApiError(404, "not_found");
  if (res.status === 422) throw new ApiError(422, "bad_input");
  if (!res.ok) throw new ApiError(res.status, "server");
}
