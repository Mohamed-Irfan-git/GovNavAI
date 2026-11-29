"use client";

import type { FieldCitation, ProcedureDraft } from "@govnav/shared";
import { AlertTriangle, ArrowLeft, Bot, CheckCircle2, LoaderCircle, Save, Sparkles } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import type { MessageKey } from "@/i18n/dictionaries";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";
import {
  cleanRecord,
  editorApi,
  formatSlDateTime,
  getPath,
  OFFLINE_MODEL,
  parseIssues,
  remapCitations,
  setPath,
  type ProcedureRecord,
  type ValidationIssue,
} from "@/lib/editor";
import { useOfficer } from "@/lib/officer-session";
import { DecisionPanel } from "./decision-panel";
import { DraftEditorContext, type DraftEditorState } from "./editor-context";
import { RecordForm } from "./record-form";
import { SourcePane } from "./source-pane";
import { scrollBehavior } from "@/lib/motion";

type Notice = { tone: "ok" | "warn"; text: string } | null;
type Busy = "save" | "approve" | "reject" | null;

const STATUS_KEY: Record<string, MessageKey> = {
  draft: "editor.statusDraft",
  approved: "editor.statusApproved",
  rejected: "editor.statusRejected",
};

function detailOf(e: unknown): unknown {
  return e instanceof ApiError ? (e as ApiError & { detail?: unknown }).detail : undefined;
}

/** /officer/procedures/drafts/[id]: source on the left, structured record on the right. */
export function DraftEditor({ id }: { id: string }) {
  const { t } = useI18n();
  const { officer, request, fetchRaw } = useOfficer();
  const api = useMemo(() => editorApi(request, fetchRaw), [request, fetchRaw]);

  const [draft, setDraft] = useState<ProcedureDraft | null>(null);
  const [record, setRecord] = useState<ProcedureRecord>({});
  const [citations, setCitations] = useState<FieldCitation[]>([]);
  const [live, setLive] = useState<ProcedureRecord | null>(null);
  const [loadError, setLoadError] = useState<MessageKey | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [issues, setIssues] = useState<ValidationIssue[]>([]);
  const [selected, setSelected] = useState<FieldCitation | null>(null);
  const [page, setPage] = useState(0);
  const sourceRef = useRef<HTMLDivElement>(null);

  const adopt = useCallback((d: ProcedureDraft) => {
    setDraft(d);
    setRecord(d.record as ProcedureRecord);
    setCitations(d.citations ?? []);
    setDirty(false);
  }, []);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const d = await api.getDraft(id);
      if (d.baseVersion !== null && d.baseVersion !== undefined) {
        setLive(await api.live(d.procedureId).catch(() => null));
      }
      adopt(d);
    } catch (e) {
      setLoadError(e instanceof ApiError && e.kind === "not_found" ? "editor.notFound" : "editor.loadFailed");
    }
  }, [api, id, adopt]);

  useEffect(() => {
    void (async () => load())();
  }, [load]);

  // Warn before leaving with unsaved edits: closing or reloading the tab (beforeunload), and
  // in-app links such as "All procedures" or the officer tabs, which navigate client-side.
  const leaveMessage = t("editor.leaveUnsaved");
  useEffect(() => {
    if (!dirty) return;
    const onLeave = (e: BeforeUnloadEvent) => e.preventDefault();
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (!(a instanceof HTMLAnchorElement) || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      const to = new URL(a.href, window.location.href);
      if (to.origin !== window.location.origin) return; // a real page load, beforeunload covers it
      if (to.pathname === window.location.pathname && to.search === window.location.search) return;
      if (!window.confirm(leaveMessage)) {
        e.preventDefault();
        e.stopPropagation(); // capture phase on document: Next's <Link> handler never runs
      }
    };
    window.addEventListener("beforeunload", onLeave);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onLeave);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty, leaveMessage]);

  const readOnly = !draft || (draft.status ?? "draft") !== "draft";

  const showCitation = useCallback((c: FieldCitation) => {
    setSelected(c);
    setPage(Math.max((c.page ?? 1) - 1, 0));
    const el = sourceRef.current;
    if (el) {
      const r = el.getBoundingClientRect();
      if (r.top < 0 || r.top > window.innerHeight) el.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
    }
  }, []);

  const ctx = useMemo<DraftEditorState>(
    () => ({
      record,
      live,
      citations,
      issues,
      readOnly,
      update: (path, value) => {
        setRecord((r) => setPath(r, path, value));
        setDirty(true);
      },
      setList: (list, items, mapping) => {
        setRecord((r) => setPath(r, list, items));
        setCitations((cs) => remapCitations(cs, list, mapping));
        setDirty(true);
      },
      showCitation,
    }),
    [record, live, citations, issues, readOnly, showCitation],
  );

  const saveNow = async (): Promise<boolean> => {
    try {
      adopt(await api.saveDraft(id, record, citations));
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) await load();
      setNotice({ tone: "warn", text: t(e instanceof ApiError && e.status === 413 ? "editor.tooLarge" : "editor.saveFailed") });
      return false;
    }
  };

  const save = async () => {
    setBusy("save");
    setNotice(null);
    if (await saveNow()) setNotice({ tone: "ok", text: t("editor.saved") });
    setBusy(null);
  };

  const approve = async (demoData: boolean, note: string) => {
    setBusy("approve");
    setNotice(null);
    setIssues([]);
    try {
      // Save first, so the stored citations (which become fieldSources) match this record.
      if (dirty && !(await saveNow())) return;
      const res = await api.approve(id, cleanRecord(record), demoData, note);
      adopt(await api.getDraft(id));
      setNotice({ tone: "ok", text: t("editor.approved", { n: Number(res.procedure.version ?? 1) }) });
    } catch (e) {
      const detail = detailOf(e);
      const status = e instanceof ApiError ? e.status : 0;
      if (status === 422 && Array.isArray(detail)) {
        setIssues(parseIssues(detail));
        setNotice({ tone: "warn", text: t("editor.invalid") });
      } else if (status === 409) {
        setNotice({ tone: "warn", text: t(detail === "live_record_changed" ? "editor.conflict" : "editor.loadFailed") });
        if (detail !== "live_record_changed") await load();
      } else if (status === 501) {
        setNotice({ tone: "warn", text: t("editor.notLocal") });
      } else if (status === 413) {
        setNotice({ tone: "warn", text: t("editor.tooLarge") });
      } else {
        setNotice({ tone: "warn", text: t("editor.errGeneric") });
      }
    } finally {
      setBusy(null);
    }
  };

  const reject = async (note: string) => {
    setBusy("reject");
    setNotice(null);
    try {
      adopt(await api.reject(id, note));
      setNotice({ tone: "ok", text: t("editor.rejected") });
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) await load();
      setNotice({ tone: "warn", text: t("editor.errGeneric") });
    } finally {
      setBusy(null);
    }
  };

  if (loadError) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8">
        <BackLink />
        <p role="alert" className="mt-4 rounded-xl bg-primary/10 p-4 font-semibold text-primary">
          {t(loadError)}
        </p>
        {loadError === "editor.loadFailed" && (
          <Button variant="secondary" className="mt-3" onClick={() => void load()}>
            {t("editor.retry")}
          </Button>
        )}
      </div>
    );
  }
  if (!draft || !officer) {
    return (
      <p role="status" className="mx-auto max-w-6xl px-4 py-8 text-muted">
        {t("editor.loading")}
      </p>
    );
  }

  const status = draft.status ?? "draft";
  const offline = draft.model === OFFLINE_MODEL;
  const warnings = draft.warnings ?? [];
  // A sample-data label on the live record carries over unless the officer clears it on purpose.
  const liveDemoData = getPath(live, "verification.demoData") === true;

  return (
    <DraftEditorContext.Provider value={ctx}>
      <div className="mx-auto max-w-7xl px-4 py-6">
        <BackLink />
        <header className="mt-3 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-extrabold break-words">{t("editor.draftFor", { id: draft.procedureId })}</h1>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
              <span className="rounded-full bg-surface-2 px-2.5 py-0.5 font-semibold text-ink ring-1 ring-line">
                {draft.baseVersion ? t("editor.revising", { n: draft.baseVersion }) : t("editor.newProcedure")}
              </span>
              <span
                className={cn(
                  "rounded-full px-2.5 py-0.5 font-bold",
                  status === "approved" ? "bg-green/15 text-green" : status === "rejected" ? "bg-primary/10 text-primary" : "bg-gold/25 text-ink",
                )}
              >
                {t(STATUS_KEY[status] ?? "editor.statusDraft")}
              </span>
              <span>{t("editor.createdBy", { name: draft.createdBy, date: formatSlDateTime(draft.createdAt) })}</span>
            </p>
          </div>
        </header>

        <p className={cn("mt-4 flex gap-2 rounded-xl p-3 text-sm", offline ? "bg-saffron/15 text-saffron-ink" : "bg-gold/15 text-ink")}>
          {offline ? <Bot aria-hidden className="mt-0.5 size-4 shrink-0" /> : <Sparkles aria-hidden className="mt-0.5 size-4 shrink-0" />}
          <span>
            <strong className="font-bold">{t("editor.model", { model: offline ? t("editor.offlineModel") : draft.model })}.</strong>{" "}
            {offline ? t("editor.offlineNote") : t("editor.aiNote")}
          </span>
        </p>

        {warnings.length > 0 && (
          <details open className="mt-3 rounded-xl bg-surface p-3 ring-1 ring-saffron/40">
            <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-bold">
              <AlertTriangle aria-hidden className="size-4 text-saffron" />
              {t("editor.warnings")} ({warnings.length})
            </summary>
            <ul className="mt-1 list-disc space-y-1 pl-6 text-sm">
              {warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </details>
        )}

        {status !== "draft" && (
          <p className="mt-3 rounded-xl bg-surface-2 p-3 text-sm font-semibold ring-1 ring-line">
            {t(status === "approved" ? "editor.closedApproved" : "editor.closedRejected", {
              name: draft.decidedBy ?? "",
              date: draft.decidedAt ? formatSlDateTime(draft.decidedAt) : "",
            })}
            {draft.note ? ` (${draft.note})` : ""}
          </p>
        )}

        <div aria-live="polite" className="mt-3">
          {notice && (
            <p
              role={notice.tone === "warn" ? "alert" : "status"}
              className={cn(
                "flex items-center gap-2 rounded-xl p-3 text-sm font-semibold",
                notice.tone === "ok" ? "bg-green/10 text-green" : "bg-primary/10 text-primary",
              )}
            >
              {notice.tone === "ok" ? <CheckCircle2 aria-hidden className="size-4" /> : <AlertTriangle aria-hidden className="size-4" />}
              {notice.text}
            </p>
          )}
        </div>

        <div className="mt-4 grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <div ref={sourceRef} className="scroll-mt-4 lg:sticky lg:top-4 lg:self-start">
            <SourcePane
              api={api}
              draftId={draft.id}
              title={draft.source.title}
              citations={citations}
              selected={selected}
              onSelect={showCitation}
              page={page}
              onPage={setPage}
            />
          </div>

          <div className="grid gap-4">
            <h2 className="text-base font-extrabold">{t("editor.record")}</h2>
            <RecordForm />
            {!readOnly && (
              <>
                <div className="sticky bottom-3 z-10 flex flex-wrap items-center gap-3 rounded-2xl bg-surface/95 p-3 shadow-lg ring-1 ring-line backdrop-blur">
                  <Button onClick={() => void save()} disabled={busy !== null || !dirty} variant="secondary">
                    {busy === "save" ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : <Save aria-hidden className="size-4" />}
                    {busy === "save" ? t("editor.saving") : t("editor.save")}
                  </Button>
                  {dirty && <span className="text-sm font-semibold text-saffron-ink">{t("editor.unsaved")}</span>}
                </div>
                <DecisionPanel
                  key={liveDemoData ? "demo" : "verified"}
                  officer={officer}
                  liveDemoData={liveDemoData}
                  busy={busy}
                  issues={issues}
                  onApprove={(demo, note) => void approve(demo, note)}
                  onReject={(note) => void reject(note)}
                />
              </>
            )}
          </div>
        </div>
      </div>
    </DraftEditorContext.Provider>
  );
}

function BackLink() {
  const { t } = useI18n();
  return (
    <Link href="/officer/procedures" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-primary hover:underline">
      <ArrowLeft aria-hidden className="size-4" />
      {t("editor.back")}
    </Link>
  );
}
