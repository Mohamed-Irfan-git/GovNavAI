"use client";

import type { DailyRow } from "@govnav/shared";
import { barFractions, formatDay, sparklinePoints, stackSegments } from "@/lib/insights";

/** Categorical slots for the three languages (validated: CVD-safe on the light surface; legends carry counts). */
export const LANG_COLORS: Record<string, string> = { si: "#b31c1c", ta: "#c98a00", en: "#2a78c0" };
/** The two daily series: questions and declined questions. */
const SERIES = { questions: "#b31c1c", declines: "#c98a00" } as const;

export interface LabelledRow {
  key: string;
  label: string;
  count: number;
}

/** Horizontal bar list: real text for every row, the bar itself is decoration. */
export function BarList({ rows, label, empty }: { rows: LabelledRow[]; label: string; empty: string }) {
  if (rows.every((r) => r.count === 0)) return <p className="text-sm text-muted">{empty}</p>;
  const widths = barFractions(rows);
  return (
    <ol aria-label={label} className="space-y-2.5">
      {rows.map((r, i) => (
        <li key={r.key} title={`${r.label}: ${r.count}`}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate font-semibold">{r.label}</span>
            <span className="shrink-0 tabular-nums text-muted">{r.count}</span>
          </div>
          <div aria-hidden className="mt-1 h-2.5 rounded-full bg-surface-2">
            <div className="h-full rounded-full bg-primary" style={{ width: `${(widths[i] ?? 0) * 100}%` }} />
          </div>
        </li>
      ))}
    </ol>
  );
}

/** One stacked bar plus a legend with counts and percentages (so identity never depends on colour). */
export function StackedBar({ rows, label, empty }: { rows: LabelledRow[]; label: string; empty: string }) {
  const segments = stackSegments(rows);
  const total = rows.reduce((a, r) => a + r.count, 0);
  if (total === 0) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <div>
      <div aria-hidden className="flex h-4 w-full gap-0.5 overflow-hidden rounded-full">
        {segments
          .filter((s) => s.count > 0)
          .map((s) => (
            <div
              key={s.key}
              className="h-full first:rounded-l-full last:rounded-r-full"
              style={{ width: `${s.share * 100}%`, background: LANG_COLORS[s.key] ?? "var(--muted)" }}
            />
          ))}
      </div>
      <ul aria-label={label} className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm">
        {segments.map((s, i) => (
          <li key={s.key} className="flex items-center gap-2">
            <span aria-hidden className="size-3 rounded-sm" style={{ background: LANG_COLORS[s.key] ?? "var(--muted)" }} />
            <span className="font-semibold">{rows[i]?.label ?? s.key}</span>
            <span className="tabular-nums text-muted">
              {s.count} · {s.pct}%
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface SparklineLabels {
  questions: string;
  declines: string;
  date: string;
  caption: string;
}

/** Daily questions and declines as two thin lines on one shared axis, with a visually hidden data table. */
export function DailySparkline({ daily, locale, labels }: { daily: DailyRow[]; locale: string; labels: SparklineLabels }) {
  const box = { width: 600, height: 120, pad: 6 };
  const max = daily.reduce((m, d) => Math.max(m, d.questions, d.declines), 0);
  const q = sparklinePoints(
    daily.map((d) => d.questions),
    max,
    box,
  );
  const dq = sparklinePoints(
    daily.map((d) => d.declines),
    max,
    box,
  );
  const slot = daily.length > 0 ? (box.width - box.pad * 2) / Math.max(1, daily.length - 1) : 0;
  const first = daily[0]?.date;
  const last = daily.at(-1)?.date;

  return (
    <figure>
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm" aria-hidden>
        <span className="flex items-center gap-2">
          <span className="h-0.5 w-4 rounded" style={{ background: SERIES.questions }} />
          {labels.questions}
        </span>
        <span className="flex items-center gap-2">
          <span className="h-0.5 w-4 rounded" style={{ background: SERIES.declines }} />
          {labels.declines}
        </span>
      </div>
      <div className="mt-2 grid grid-cols-[auto_1fr] gap-x-2">
        <div aria-hidden className="flex h-32 flex-col justify-between text-right text-xs tabular-nums text-muted">
          <span>{max}</span>
          <span>0</span>
        </div>
        <svg
          aria-hidden
          viewBox={`0 0 ${box.width} ${box.height}`}
          preserveAspectRatio="none"
          className="h-32 w-full overflow-visible"
        >
          <line
            x1={box.pad}
            x2={box.width - box.pad}
            y1={box.height - box.pad}
            y2={box.height - box.pad}
            stroke="var(--line)"
            vectorEffect="non-scaling-stroke"
          />
          <polyline points={q} fill="none" stroke={SERIES.questions} strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          <polyline points={dq} fill="none" stroke={SERIES.declines} strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          {daily.map((d, i) => (
            <rect
              key={d.date}
              x={box.pad + i * slot - slot / 2}
              y={0}
              width={Math.max(slot, 4)}
              height={box.height}
              fill="transparent"
              className="hover:fill-ink/5"
            >
              <title>{`${formatDay(d.date, locale)}: ${labels.questions} ${d.questions}, ${labels.declines} ${d.declines}`}</title>
            </rect>
          ))}
        </svg>
        {first && last && (
          <div aria-hidden className="col-start-2 mt-1 flex justify-between text-xs text-muted">
            <span>{formatDay(first, locale)}</span>
            <span>{formatDay(last, locale)}</span>
          </div>
        )}
      </div>
      <table className="sr-only">
        <caption>{labels.caption}</caption>
        <thead>
          <tr>
            <th scope="col">{labels.date}</th>
            <th scope="col">{labels.questions}</th>
            <th scope="col">{labels.declines}</th>
          </tr>
        </thead>
        <tbody>
          {daily.map((d) => (
            <tr key={d.date}>
              <th scope="row">{formatDay(d.date, locale, { day: "numeric", month: "long", year: "numeric" })}</th>
              <td>{d.questions}</td>
              <td>{d.declines}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
