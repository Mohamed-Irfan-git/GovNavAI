"use client";

import { BadgeCheck, FileClock, FilePen, SquarePen } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import type { MessageKey } from "@/i18n/dictionaries";
import { cn } from "@/lib/cn";
import {
  editorApi,
  formatSlDateTime,
  OFFLINE_MODEL,
  pick,
  type DraftSummary,
  type ProcedureListResponse,
} from "@/lib/editor";
import { useOfficer } from "@/lib/officer-session";
import { formatSlDate } from "@/lib/sl";
import { NewDraftForm } from "./new-draft-form";
import { scrollBehavior } from "@/lib/motion";

const STATUS: Record<DraftSummary["status"], { key: MessageKey; cls: string }> = {
  draft: { key: "editor.statusDraft", cls: "bg-gold/25 text-ink" },
  approved: { key: "editor.statusApproved", cls: "bg-green/15 text-green" },
  rejected: { key: "editor.statusRejected", cls: "bg-primary/10 text-primary" },
};

/** /officer/procedures: live records with their verification stamp, drafts, and a new-draft form. */
export function ProceduresConsole() {
  const { t, lang } = useI18n();
  const router = useRouter();
  const { request, fetchRaw } = useOfficer();
  const api = useMemo(() => editorApi(request, fetchRaw), [request, fetchRaw]);
  const [data, setData] = useState<ProcedureListResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [choice, setChoice] = useState("");
  const formRef = useRef<HTMLFormElement>(null);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      setData(await api.list());
    } catch {
      setFailed(true);
    }
  }, [api]);

  useEffect(() => {
    void (async () => load())();
  }, [load]);

  const revise = (id: string) => {
    setChoice(id);
    formRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
    formRef.current?.focus({ preventScroll: true });
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-6">
      <h1 className="flex items-center gap-2 text-2xl font-extrabold">
        <SquarePen aria-hidden className="size-6 text-primary" />
        {t("editor.title")}
      </h1>
      <p className="mt-1 max-w-3xl text-muted">{t("editor.intro")}</p>

      {failed && (
        <div role="alert" className="mt-4 flex flex-wrap items-center gap-3 rounded-xl bg-primary/10 p-3 text-sm font-semibold text-primary">
          {t("editor.loadFailed")}
          <Button variant="secondary" onClick={() => void load()}>
            {t("editor.retry")}
          </Button>
        </div>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="grid content-start gap-6">
          <section aria-labelledby="live-heading">
            <h2 id="live-heading" className="mb-2 text-lg font-extrabold">
              {t("editor.liveTitle")}
            </h2>
            {!data && !failed && (
              <p role="status" className="text-muted">
                {t("editor.loading")}
              </p>
            )}
            <ul className="grid gap-2">
              {data?.items.map((p) => {
                const v = p.verification;
                return (
                  <li key={p.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-surface p-3 ring-1 ring-line">
                    <div className="min-w-0 flex-1">
                      <p className="font-bold">{pick(p.name, lang, p.id)}</p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                        <code className="font-mono">{p.id}</code>
                        <span aria-hidden>·</span>
                        <span>{t(`editor.cat.${p.category}` as MessageKey)}</span>
                        <span aria-hidden>·</span>
                        <span className="font-semibold text-ink">{t("editor.version", { n: p.version })}</span>
                      </p>
                      <p className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                        {v.verifiedBy && v.verifiedAt ? (
                          <span className="inline-flex items-center gap-1 text-green">
                            <BadgeCheck aria-hidden className="size-3.5" />
                            {t("editor.verifiedBy", { name: v.verifiedBy, date: formatSlDate(v.verifiedAt) })}
                          </span>
                        ) : (
                          <span className="text-muted">{t("editor.notVerified")}</span>
                        )}
                        {v.demoData && (
                          <span className="rounded-full bg-saffron/15 px-2 py-0.5 font-bold text-saffron-ink">{t("editor.sampleData")}</span>
                        )}
                      </p>
                    </div>
                    <Button variant="outline" onClick={() => revise(p.id)}>
                      <FilePen aria-hidden className="size-4" />
                      {t("editor.revise")}
                    </Button>
                  </li>
                );
              })}
            </ul>
          </section>

          <section aria-labelledby="drafts-heading">
            <h2 id="drafts-heading" className="mb-2 text-lg font-extrabold">
              {t("editor.draftsTitle")}
            </h2>
            {data && data.drafts.length === 0 && <p className="text-muted">{t("editor.noDrafts")}</p>}
            <ul className="grid gap-2">
              {data?.drafts.map((d) => {
                const s = STATUS[d.status] ?? STATUS.draft;
                return (
                  <li key={d.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-surface p-3 ring-1 ring-line">
                    <FileClock aria-hidden className="size-5 shrink-0 text-muted" />
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 font-bold">
                        {pick(d.name, lang, d.procedureId)}
                        <span className={cn("rounded-full px-2 py-0.5 text-xs font-bold", s.cls)}>{t(s.key)}</span>
                      </p>
                      <p className="mt-0.5 text-xs text-muted">
                        <code className="font-mono">{d.procedureId}</code> · {d.sourceTitle}
                      </p>
                      <p className="mt-0.5 text-xs text-muted">
                        {t("editor.createdBy", { name: d.createdBy, date: formatSlDateTime(d.createdAt) })} ·{" "}
                        {t("editor.model", { model: d.model === OFFLINE_MODEL ? t("editor.offlineModel") : d.model })}
                      </p>
                      {d.decidedBy && d.decidedAt && (
                        <p className="mt-0.5 text-xs text-muted">
                          {t("editor.decidedBy", { name: d.decidedBy, date: formatSlDateTime(d.decidedAt) })}
                        </p>
                      )}
                      <p className="mt-0.5 text-xs text-muted">
                        {t("editor.counts", { citations: d.citations, warnings: d.warnings })}
                      </p>
                    </div>
                    <Link
                      href={`/officer/procedures/drafts/${encodeURIComponent(d.id)}`}
                      className="inline-flex min-h-12 items-center rounded-xl bg-surface-2 px-4 font-semibold ring-1 ring-line hover:bg-white"
                    >
                      {t("editor.open")}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>

        <div className="lg:sticky lg:top-4 lg:self-start">
          <NewDraftForm
            ref={formRef}
            api={api}
            procedures={data?.items ?? []}
            procedureChoice={choice}
            onProcedureChoice={setChoice}
            onCreated={(d) => router.push(`/officer/procedures/drafts/${encodeURIComponent(d.id)}`)}
          />
        </div>
      </div>
    </div>
  );
}
