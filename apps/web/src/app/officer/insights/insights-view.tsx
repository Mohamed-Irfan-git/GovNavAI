"use client";

import { AlertTriangle, FilePlus2, Lock, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useI18n } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import type { MessageKey } from "@/i18n/dictionaries";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import {
  formatDay,
  INSIGHT_WINDOWS,
  insightsPath,
  LOCALES,
  percent,
  type CountRow,
  type InsightsSummary,
  type InsightWindow,
} from "@/lib/insights";
import { useOfficer } from "@/lib/officer-session";
import { BarList, DailySparkline, StackedBar, type LabelledRow } from "./charts";

type L10n = Record<"si" | "ta" | "en", string>;

const LANG_LABEL: Record<string, MessageKey> = { si: "lang.siFull", ta: "lang.taFull", en: "lang.enFull" };
const VARIETY_LABEL: Record<string, MessageKey> = {
  si: "insights.variety.si",
  ta: "insights.variety.ta",
  en: "insights.variety.en",
  singlish: "insights.variety.singlish",
  tanglish: "insights.variety.tanglish",
};
const DECLINE_LABEL: Record<string, MessageKey> = {
  low_confidence: "insights.reason.low_confidence",
  out_of_scope: "insights.reason.out_of_scope",
  unsafe: "insights.reason.unsafe",
  error: "insights.reason.error",
};
const VISIT_REASON_LABEL: Record<string, MessageKey> = {
  missing_document: "insights.visit.reason.missing_document",
  wrong_office: "insights.visit.reason.wrong_office",
  wrong_form: "insights.visit.reason.wrong_form",
  office_closed: "insights.visit.reason.office_closed",
  other: "insights.visit.reason.other",
};
const REPORTER_LABEL: Record<string, MessageKey> = { citizen: "insights.visit.citizen", officer: "insights.visit.officer" };

type Load = { state: "loading" } | { state: "error" } | { state: "ready"; data: InsightsSummary };

export function InsightsView() {
  const { t, lang } = useI18n();
  const { request } = useOfficer();
  const [days, setDays] = useState<InsightWindow>(30);
  const [reload, setReload] = useState(0);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [last, setLast] = useState<InsightsSummary | null>(null);
  const [names, setNames] = useState<Map<string, L10n>>(new Map());

  // "loading" is set by the handlers that change the window or retry, so the
  // effect only subscribes to the response.
  function choose(n: InsightWindow) {
    if (n === days) return;
    setLoad({ state: "loading" });
    setDays(n);
  }
  function retry() {
    setLoad({ state: "loading" });
    setReload((n) => n + 1);
  }

  useEffect(() => {
    let alive = true;
    request<InsightsSummary>(insightsPath(days))
      .then((data) => {
        if (!alive) return;
        setLoad({ state: "ready", data });
        setLast(data);
      })
      .catch(() => alive && setLoad({ state: "error" }));
    return () => {
      alive = false;
    };
  }, [days, reload, request]);

  useEffect(() => {
    let alive = true;
    api
      .procedures()
      .then((r) => alive && setNames(new Map(r.items.map((p) => [p.id, p.name]))))
      .catch(() => {
        /* names fall back to ids */
      });
    return () => {
      alive = false;
    };
  }, []);

  const data = load.state === "ready" ? load.data : last;
  const locale = LOCALES[lang];
  const label = (map: Record<string, MessageKey>, key: string) => (map[key] ? t(map[key]) : key);
  const labelled = (rows: CountRow[] | undefined, map: Record<string, MessageKey>): LabelledRow[] =>
    (rows ?? []).map((r) => ({ ...r, label: label(map, r.key) }));

  const topRows = useMemo<LabelledRow[]>(
    () =>
      (data?.topProcedures ?? []).map((r) => ({
        ...r,
        label: names.get(r.key)?.[lang] ?? r.key,
      })),
    [data, names, lang],
  );

  return (
    <div className="mx-auto max-w-6xl px-4 py-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-extrabold">{t("officer.insights")}</h1>
          <p className="mt-1 text-muted">{t("insights.intro")}</p>
        </div>
        <div role="group" aria-label={t("insights.window")} className="flex gap-1 rounded-xl bg-surface-2 p-1 ring-1 ring-line">
          {INSIGHT_WINDOWS.map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={days === n}
              onClick={() => choose(n)}
              className={cn(
                "min-h-11 rounded-lg px-3 text-sm font-semibold whitespace-nowrap",
                days === n ? "bg-primary text-white" : "text-ink hover:bg-surface",
              )}
            >
              {t("insights.days", { n })}
            </button>
          ))}
        </div>
      </div>

      <p className="mt-2 flex items-start gap-1.5 text-xs text-muted">
        <Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        {t("insights.privacy")}
      </p>

      <div aria-live="polite" className="mt-3">
        {load.state === "loading" && (
          <p role="status" className="text-sm text-muted">
            {t("insights.loading")}
          </p>
        )}
        {load.state === "error" && (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl bg-primary/10 p-3 text-sm font-semibold text-primary">
            {t("insights.error")}
            <Button variant="outline" onClick={retry}>
              <RefreshCw aria-hidden className="size-4" />
              {t("insights.retry")}
            </Button>
          </div>
        )}
      </div>

      {data && (
        <div aria-busy={load.state === "loading"} className={cn("mt-3 space-y-5", load.state === "loading" && "opacity-60")}>
          <p className="text-sm text-muted">
            {t("insights.range", {
              since: formatDay(data.since, locale, { day: "numeric", month: "short", year: "numeric" }),
              until: formatDay(data.until, locale, { day: "numeric", month: "short", year: "numeric" }),
            })}
          </p>

          {data.sampleData && (
            <p className="flex items-start gap-2 rounded-xl bg-gold/20 p-3 text-sm font-semibold text-ink ring-1 ring-gold">
              <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-saffron-ink" />
              {t("insights.sample")}
            </p>
          )}

          <Kpis data={data} />

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 [&>*]:min-w-0">
            <Card title={t("insights.top.title")}>
              <BarList rows={topRows} label={t("insights.top.title")} empty={t("insights.top.empty")} />
            </Card>
            <div className="space-y-5">
              <Card title={t("insights.lang.title")}>
                <StackedBar rows={labelled(data.languages, LANG_LABEL)} label={t("insights.lang.title")} empty={t("insights.lang.empty")} />
              </Card>
              <Card title={t("insights.variety.title")}>
                <BarList
                  rows={labelled(data.varieties, VARIETY_LABEL)}
                  label={t("insights.variety.title")}
                  empty={t("insights.lang.empty")}
                />
              </Card>
            </div>
          </div>

          <Card title={t("insights.daily.title")}>
            <DailySparkline
              daily={data.daily ?? []}
              locale={locale}
              labels={{
                questions: t("insights.daily.questions"),
                declines: t("insights.daily.declines"),
                date: t("insights.daily.date"),
                caption: t("insights.daily.caption"),
              }}
            />
            <Peak data={data} locale={locale} />
          </Card>

          <GapsTable data={data} label={(k) => label(DECLINE_LABEL, k)} />

          <Card title={t("insights.visit.title")}>
            <FirstVisit data={data} label={label} labelled={labelled} />
          </Card>
        </div>
      )}
    </div>
  );
}

function Card({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={cn("min-w-0 rounded-2xl bg-surface p-5 ring-1 ring-line", className)}>
      <h2 className="mb-4 text-lg font-bold">{title}</h2>
      {children}
    </section>
  );
}

function Tile({ label, value, hint, muted }: { label: string; value: string; hint: string; muted?: boolean }) {
  return (
    <div className="rounded-2xl bg-surface p-4 ring-1 ring-line">
      <dt className="text-sm font-semibold text-muted">{label}</dt>
      <dd className={cn("mt-1 font-extrabold tabular-nums", muted ? "text-lg text-muted" : "text-3xl text-ink")}>{value}</dd>
      <dd className="mt-0.5 text-xs text-muted">{hint}</dd>
    </div>
  );
}

function Kpis({ data }: { data: InsightsSummary }) {
  const { t } = useI18n();
  const answeredPct = percent(data.answered, data.totalQuestions);
  const fv = data.firstVisit;
  const fvPct = fv.reports > 0 ? Math.round((fv.rate ?? fv.successes / fv.reports) * 100) : null;
  return (
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Tile
        label={t("insights.kpi.questions")}
        value={String(data.totalQuestions)}
        hint={t("insights.kpi.questionsHint", { answered: data.answered, declined: data.declined })}
      />
      <Tile
        label={t("insights.kpi.answered")}
        value={answeredPct === null ? "–" : `${answeredPct}%`}
        hint={t("insights.kpi.answeredHint")}
      />
      <Tile label={t("insights.kpi.declines")} value={String(data.declined)} hint={t("insights.kpi.declinesHint")} />
      {fvPct === null ? (
        <Tile label={t("insights.kpi.firstVisit")} value={t("insights.kpi.noReports")} hint={t("insights.kpi.noReportsHint")} muted />
      ) : (
        <Tile
          label={t("insights.kpi.firstVisit")}
          value={`${fvPct}%`}
          hint={t("insights.kpi.firstVisitHint", { n: fv.reports })}
        />
      )}
    </dl>
  );
}

function Peak({ data, locale }: { data: InsightsSummary; locale: string }) {
  const { t } = useI18n();
  const peak = (data.daily ?? []).reduce<{ date: string; questions: number } | null>(
    (best, d) => (d.questions > (best?.questions ?? 0) ? d : best),
    null,
  );
  if (!peak) return null;
  return (
    <p className="mt-3 text-sm text-muted">
      {t("insights.daily.peak", { date: formatDay(peak.date, locale, { weekday: "short", day: "numeric", month: "short" }), n: peak.questions })}
    </p>
  );
}

function GapsTable({ data, label }: { data: InsightsSummary; label: (key: string) => string }) {
  const { t } = useI18n();
  const rows = data.declines ?? [];
  return (
    <section className="min-w-0 rounded-2xl bg-surface p-5 ring-1 ring-line">
      <h2 className="text-lg font-bold">{t("insights.gaps.title")}</h2>
      <p className="mt-1 mb-4 max-w-3xl text-sm text-muted">{t("insights.gaps.intro")}</p>
      {rows.length === 0 ? (
        <p className="text-sm text-muted">{t("insights.gaps.empty")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <caption className="sr-only">{t("insights.gaps.title")}</caption>
            <thead className="border-b border-line text-xs font-semibold uppercase tracking-wide text-muted">
              <tr>
                <th scope="col" className="py-2 pr-4">
                  {t("insights.gaps.reason")}
                </th>
                <th scope="col" className="py-2 pr-4 text-right">
                  {t("insights.gaps.count")}
                </th>
                <th scope="col" className="py-2 pr-4">
                  {t("insights.gaps.examples")}
                </th>
                <th scope="col" className="py-2">
                  {t("insights.gaps.action")}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.reason} className="border-b border-line align-top last:border-0">
                  <th scope="row" className="py-3 pr-4 font-semibold">
                    {label(r.reason)}
                  </th>
                  <td className="py-3 pr-4 text-right tabular-nums">{r.count}</td>
                  <td className="py-3 pr-4">
                    {(r.examples ?? []).length > 0 ? (
                      <ul className="space-y-1">
                        {(r.examples ?? []).map((q) => (
                          <li key={q} className="rounded-lg bg-surface-2 px-2 py-1">
                            {q}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <span className="text-muted">{t("insights.gaps.noExamples")}</span>
                    )}
                  </td>
                  <td className="py-3">
                    {r.reason === "low_confidence" && (
                      <Link
                        href="/officer/procedures"
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 font-semibold whitespace-nowrap text-primary hover:bg-primary/5"
                      >
                        <FilePlus2 aria-hidden className="size-4" />
                        {t("insights.gaps.draft")}
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function FirstVisit({
  data,
  label,
  labelled,
}: {
  data: InsightsSummary;
  label: (map: Record<string, MessageKey>, key: string) => string;
  labelled: (rows: CountRow[] | undefined, map: Record<string, MessageKey>) => LabelledRow[];
}) {
  const { t } = useI18n();
  const fv = data.firstVisit;
  if (fv.reports === 0) return <p className="text-sm text-muted">{t("insights.visit.empty")}</p>;
  const outcome: LabelledRow[] = [
    { key: "success", label: t("insights.visit.success"), count: fv.successes },
    { key: "return", label: t("insights.visit.return"), count: fv.reports - fv.successes },
  ];
  return (
    <div className="grid gap-6 md:grid-cols-3">
      <div>
        <BarList rows={outcome} label={t("insights.visit.title")} empty={t("insights.visit.empty")} />
      </div>
      <div>
        <h3 className="mb-3 text-sm font-bold">{t("insights.visit.reasonsTitle")}</h3>
        <BarList rows={labelled(fv.reasons, VISIT_REASON_LABEL)} label={t("insights.visit.reasonsTitle")} empty="–" />
      </div>
      <div>
        <h3 className="mb-3 text-sm font-bold">{t("insights.visit.byReporter")}</h3>
        <ul className="space-y-2 text-sm">
          {(fv.byReporter ?? []).map((r) => (
            <li key={r.key} className="flex justify-between gap-3">
              <span>{label(REPORTER_LABEL, r.key)}</span>
              <span className="tabular-nums font-semibold">{r.count}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
