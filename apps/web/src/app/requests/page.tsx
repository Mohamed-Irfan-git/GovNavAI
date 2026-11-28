"use client";

import type { CitizenRequest } from "@govnav/shared";
import { ArrowRight, CheckCircle2, Lock, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useI18n } from "@/components/providers/i18n-provider";
import type { MessageKey } from "@/i18n/dictionaries";
import { api, type ProcedureSummary } from "@/lib/api";
import { checklistProgress, dismissedThisSession, LOCALES, shouldAskOutcome } from "@/lib/insights";
import { getPack, listRequests } from "@/lib/store";
import { VisitQuestion } from "./visit-question";

const STATUS_LABEL: Record<NonNullable<CitizenRequest["status"]>, MessageKey> = {
  exploring: "feedback.status.exploring",
  checklist: "feedback.status.checklist",
  form_ready: "feedback.status.form_ready",
  visited: "feedback.status.visited",
};

export default function RequestsPage() {
  const { t, lang } = useI18n();
  const [rows, setRows] = useState<CitizenRequest[] | null>(null);
  const [withPack, setWithPack] = useState<Set<string>>(new Set());
  const [procedures, setProcedures] = useState<Map<string, ProcedureSummary>>(new Map());
  // sessionStorage is read lazily; on the server it is absent and the helper returns an empty set.
  const [dismissed, setDismissed] = useState<Set<string>>(() => dismissedThisSession());
  const [thanked, setThanked] = useState<Set<string>>(new Set());

  useEffect(() => {
    let alive = true;
    void listRequests().then(async (list) => {
      if (!alive) return;
      setRows(list);
      // A Visit pack built for this request also counts as "got far enough to visit".
      const packs = await Promise.all(list.map((r) => getPack(r.procedureId)));
      if (!alive) return;
      setWithPack(new Set(list.filter((r, i) => packs[i]?.requestId === r.id).map((r) => r.id)));
    });
    api
      .procedures()
      .then((res) => alive && setProcedures(new Map(res.items.map((p) => [p.id, p]))))
      .catch(() => {
        /* offline: names fall back to ids */
      });
    return () => {
      alive = false;
    };
  }, []);

  const locale = LOCALES[lang];

  function replace(next: CitizenRequest) {
    setRows((cur) => (cur ?? []).map((r) => (r.id === next.id ? next : r)));
    setThanked((cur) => new Set(cur).add(next.id));
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-6">
      <h1 className="text-2xl font-extrabold">{t("requests.title")}</h1>
      <p className="mt-1 flex items-start gap-1.5 text-sm text-muted">
        <Lock aria-hidden className="mt-0.5 size-4 shrink-0" />
        {t("requests.empty")}
      </p>
      <ul className="mt-4 space-y-3">
        {(rows ?? []).map((r) => {
          const summary = procedures.get(r.procedureId);
          const name = summary?.name[lang] ?? r.procedureId.replaceAll("-", " ");
          const { done, total } = checklistProgress(r, summary?.documentCount);
          const ask = shouldAskOutcome(r, withPack.has(r.id)) && !dismissed.has(r.id);
          return (
            <li key={r.id} className="space-y-2">
              <Link
                href={`/procedures/${r.procedureId}`}
                aria-label={t("feedback.openRequest", { name })}
                className="flex min-h-11 items-center justify-between gap-3 rounded-2xl bg-surface p-4 ring-1 ring-line hover:ring-primary/40"
              >
                <span className="min-w-0">
                  <span className="block font-bold">{name}</span>
                  <span className="mt-0.5 block text-sm font-semibold text-ink">
                    {t(STATUS_LABEL[r.status ?? "exploring"])}
                  </span>
                  <span className="mt-0.5 block text-sm text-muted">
                    {t("feedback.updated", { date: new Date(r.updatedAt).toLocaleDateString(locale) })}
                    {total > 0 && <> · {t("feedback.documents", { done, total })}</>}
                  </span>
                  {total > 0 && (
                    <span aria-hidden className="mt-2 block h-1.5 w-40 max-w-full rounded-full bg-surface-2">
                      <span
                        className="block h-full rounded-full bg-green"
                        style={{ width: `${Math.round((done / total) * 100)}%` }}
                      />
                    </span>
                  )}
                  {r.outcome === "first_visit_success" && (
                    <span className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-green">
                      <CheckCircle2 aria-hidden className="size-4" />
                      {t("feedback.outcomeSuccess")}
                    </span>
                  )}
                  {r.outcome === "needed_return" && (
                    <span className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-saffron-ink">
                      <RotateCcw aria-hidden className="size-4" />
                      {t("feedback.outcomeReturn")}
                    </span>
                  )}
                </span>
                <ArrowRight aria-hidden className="size-5 shrink-0 text-primary" />
              </Link>
              {ask && (
                <VisitQuestion
                  request={r}
                  onAnswered={replace}
                  onDismiss={() => setDismissed((cur) => new Set(cur).add(r.id))}
                />
              )}
              <div aria-live="polite">
                {thanked.has(r.id) && (
                  <p className="rounded-xl bg-green/10 px-3 py-2 text-sm font-semibold text-green">{t("feedback.thanks")}</p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
