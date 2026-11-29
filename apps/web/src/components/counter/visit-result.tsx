"use client";

import type { FormMap } from "@govnav/shared";
import { AlertTriangle, CheckCircle2, CircleHelp, FileText, Hand, Info, Landmark, ShieldAlert } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import type { Lang, MessageKey } from "@/i18n/dictionaries";
import { api, ApiError, type OfficeRow, type ProcedureDetail } from "@/lib/api";
import { cn } from "@/lib/cn";
import { suggestedReason, summarise, type CounterField, type CounterWarning } from "@/lib/counter";
import { formatSlDate } from "@/lib/sl";
import type { QrPayload } from "@/lib/visit-pack";
import { VisitOutcome } from "./visit-outcome";

type PublicForm = Omit<FormMap, "pdfPath">;
type Load<T> = { key: string; data: T } | { key: string; error: "notFound" | "failed" };

const LANG_KEY: Record<Lang, MessageKey> = { si: "lang.siFull", ta: "lang.taFull", en: "lang.enFull" };

function failure(e: unknown): "notFound" | "failed" {
  return e instanceof ApiError && e.status === 404 ? "notFound" : "failed";
}

/** Loads one public record for a key; `null` while the current key is still loading. */
function useRecord<T>(key: string | null, load: () => Promise<T>): Load<T> | null {
  const [res, setRes] = useState<Load<T> | null>(null);
  useEffect(() => {
    if (!key) return;
    let alive = true;
    load().then(
      (data) => alive && setRes({ key, data }),
      (e: unknown) => alive && setRes({ key, error: failure(e) }),
    );
    return () => {
      alive = false;
    };
    // `load` is rebuilt every render; the key says when to fetch again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return key && res?.key === key ? res : null;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
      <dt className="text-sm text-muted sm:w-44 sm:shrink-0">{label}</dt>
      <dd className="font-semibold">{children}</dd>
    </div>
  );
}

function FieldList({ fields, empty, icon }: { fields: CounterField[]; empty: string; icon: ReactNode }) {
  const { t, lang } = useI18n();
  if (fields.length === 0) return <p className="mt-1 text-sm text-muted">{empty}</p>;
  return (
    <ul className="mt-2 space-y-2">
      {fields.map((f) => (
        <li key={f.id} className="flex gap-2 rounded-xl bg-surface-2 p-3">
          <span className="mt-0.5 shrink-0">{icon}</span>
          <span>
            <span className="font-semibold">{f.label[lang]}</span>
            {f.number && <span className="ml-2 text-xs text-muted">{t("counter.fieldNumber", { number: f.number })}</span>}
            {f.hint && <span className="block text-sm text-muted">{f.hint[lang]}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Everything the officer needs about this citizen's visit, built from the Visit pack plus the
 * verified public records. The pack itself stays in this browser.
 */
export function VisitResult({
  payload,
  offices,
  selectedOfficeId,
  onRetry,
  attempt,
}: {
  payload: QrPayload;
  offices: OfficeRow[] | null;
  selectedOfficeId: string | null;
  onRetry: () => void;
  attempt: number;
}) {
  const { t, lang } = useI18n();
  const [now] = useState(() => new Date());

  const proc = useRecord<ProcedureDetail>(`${payload.p}#${attempt}`, () => api.procedure(payload.p));
  const form = useRecord<PublicForm>(payload.f ? `${payload.f}#${attempt}` : null, () => api.form(payload.f ?? ""));

  const detail = proc && "data" in proc ? proc.data : null;
  const formData = form && "data" in form ? form.data : null;
  const selectedOffice = offices?.find((o) => o.id === selectedOfficeId) ?? null;
  const packOffice = payload.o ? (offices?.find((o) => o.id === payload.o) ?? null) : null;
  const summary = useMemo(
    () =>
      detail
        ? summarise(payload, detail.procedure, formData, {
            selectedOfficeId,
            selectedOfficeHandles: selectedOffice?.handles ?? null,
            selectedOfficeArea: selectedOffice?.adminArea ?? null,
            packOfficeArea: packOffice?.adminArea ?? null,
            now,
          })
        : null,
    [detail, formData, payload, selectedOfficeId, selectedOffice, packOffice, now],
  );

  // Move focus to the result once it is ready, so keyboard and screen-reader users land on it.
  const headingRef = useRef<HTMLHeadingElement>(null);
  const ready = Boolean(summary);
  useEffect(() => {
    if (ready) headingRef.current?.focus();
  }, [ready]);

  const officeName = (id: string) => offices?.find((o) => o.id === id)?.name[lang] ?? t("counter.officeUnknown", { id });

  if (!proc) {
    return (
      <p role="status" className="rounded-2xl bg-surface p-6 text-muted ring-1 ring-line">
        {t("counter.loading")}
      </p>
    );
  }
  if ("error" in proc || !detail || !summary) {
    const notFound = "error" in proc && proc.error === "notFound";
    return (
      <div role="alert" className="rounded-2xl bg-surface p-6 ring-1 ring-line">
        <p className="font-semibold text-primary">{t(notFound ? "counter.procNotFound" : "counter.loadFailed")}</p>
        {!notFound && (
          <Button variant="secondary" className="mt-3" onClick={onRetry}>
            {t("counter.retry")}
          </Button>
        )}
      </div>
    );
  }

  const p = detail.procedure;
  const draft = p.verification.status !== "approved";
  const demo = Boolean(p.verification.demoData);
  const total = p.requiredDocuments.length;
  const tickedCount = summary.have.length + summary.conditional.filter((d) => d.has).length;

  const warningText = (w: CounterWarning): string => {
    switch (w.kind) {
      case "stale":
        return t("counter.warnStale", { days: w.days });
      case "future":
        return t("counter.warnFuture");
      case "badDate":
        return t("counter.warnBadDate");
      case "officeMismatch":
        return t("counter.warnOffice", { pack: officeName(w.packOfficeId), mine: officeName(w.selectedOfficeId) });
      case "officeOtherStep":
        return t("counter.noteOfficeStep", { pack: officeName(w.packOfficeId), mine: officeName(w.selectedOfficeId) });
      case "formMismatch":
        return t("counter.warnForm");
      case "checklistChanged":
        return t("counter.warnChecklist", { then: w.then, now: w.now });
    }
  };

  return (
    <article aria-labelledby="counter-proc" className="space-y-5">
      <header className="rounded-2xl bg-primary-deep p-5 text-white">
        <p className="flex items-center gap-2 text-sm text-white/80">
          <Landmark aria-hidden className="size-4" />
          {detail.summary.office[lang]}
        </p>
        <h2
          id="counter-proc"
          ref={headingRef}
          tabIndex={-1}
          className="mt-1 text-2xl leading-tight font-extrabold focus:outline-none"
        >
          {p.name[lang]}
        </h2>
        {draft && (
          <p className="mt-2 rounded-lg bg-gold px-2 py-1 text-xs font-bold text-ink sm:w-fit">{t("counter.draftRecord")}</p>
        )}
        {demo && (
          <p className="mt-2 rounded-lg bg-gold px-2 py-1 text-xs font-bold text-ink sm:w-fit">{t("counter.sampleData")}</p>
        )}
      </header>

      <section className="rounded-2xl bg-surface p-5 ring-1 ring-line">
        <dl className="space-y-3">
          <Row label={t("counter.officeFlow")}>{p.officeFlow[lang]}</Row>
          <Row label={t("counter.citizenLanguage")}>{t(LANG_KEY[payload.l])}</Row>
          <Row label={t("counter.issued")}>{payload.t ? formatSlDate(payload.t) : "?"}</Row>
          <Row label={t("counter.name")}>{payload.n?.trim() ? payload.n : <span className="font-normal text-muted">{t("counter.noName")}</span>}</Row>
          <Row label={t("counter.packOffice")}>
            {payload.o ? officeName(payload.o) : <span className="font-normal text-muted">{t("counter.noPackOffice")}</span>}
          </Row>
        </dl>
      </section>

      {summary.warnings.length > 0 && (
        <ul className="space-y-2">
          {summary.warnings.map((w) =>
            w.kind === "officeOtherStep" ? (
              // Informational: this office is a normal step of the procedure.
              <li key={w.kind} className="flex gap-2 rounded-xl bg-surface-2 p-3 text-sm text-ink ring-1 ring-line">
                <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
                {warningText(w)}
              </li>
            ) : (
              <li
                key={w.kind}
                className="flex gap-2 rounded-xl bg-saffron/15 p-3 text-sm font-semibold text-saffron-ink ring-1 ring-saffron/40"
              >
                <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
                {warningText(w)}
              </li>
            ),
          )}
        </ul>
      )}

      <section aria-labelledby="counter-docs" className="rounded-2xl bg-surface p-5 ring-1 ring-line">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 id="counter-docs" className="text-lg font-bold">
            {t("counter.documents")}
          </h3>
          <p className="text-sm text-muted">{t("counter.documentsCount", { have: tickedCount, total })}</p>
        </div>
        <ul className="mt-3 space-y-2">
          {summary.missing.map((d) => (
            <li key={d.id} className="flex items-start justify-between gap-3 rounded-xl bg-saffron/10 p-3 ring-1 ring-saffron/40">
              <span>
                <span className="font-semibold">{d.name[lang]}</span>
                {d.note && <span className="block text-sm text-muted">{d.note[lang]}</span>}
              </span>
              <span className="flex shrink-0 items-center gap-1 text-sm font-bold text-saffron-ink">
                <CircleHelp aria-hidden className="size-4" />
                {t("counter.askFor")}
              </span>
            </li>
          ))}
          {summary.have.map((d) => (
            <li key={d.id} className="flex items-start justify-between gap-3 rounded-xl bg-surface-2 p-3">
              <span>
                <span className="font-semibold">{d.name[lang]}</span>
                {d.note && <span className="block text-sm text-muted">{d.note[lang]}</span>}
              </span>
              <span className="flex shrink-0 items-center gap-1 text-sm font-bold text-green">
                <CheckCircle2 aria-hidden className="size-4" />
                {t("counter.hasIt")}
              </span>
            </li>
          ))}
        </ul>
        {summary.conditional.length > 0 && (
          <>
            <h4 className="mt-4 font-semibold">{t("counter.conditionalTitle")}</h4>
            <ul className="mt-2 space-y-2">
              {summary.conditional.map((d) => (
                <li key={d.id} className="flex items-start justify-between gap-3 rounded-xl bg-surface-2 p-3">
                  <span>
                    <span className="font-semibold">{d.name[lang]}</span>
                    <span className="block text-sm text-muted">{d.condition[lang]}</span>
                    {d.note && <span className="block text-sm text-muted">{d.note[lang]}</span>}
                  </span>
                  <span className={cn("flex shrink-0 items-center gap-1 text-sm font-bold", d.has ? "text-green" : "text-saffron-ink")}>
                    {d.has ? <CheckCircle2 aria-hidden className="size-4" /> : <CircleHelp aria-hidden className="size-4" />}
                    {t(d.has ? "counter.hasIt" : "counter.askFor")}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="mt-3 text-xs text-muted">{t("counter.selfReported")}</p>
      </section>

      <section aria-labelledby="counter-form" className="rounded-2xl bg-surface p-5 ring-1 ring-line">
        <h3 id="counter-form" className="flex items-center gap-2 text-lg font-bold">
          <FileText aria-hidden className="size-5 text-primary" />
          {t("counter.formTitle")}
        </h3>
        {!payload.f ? (
          <p className="mt-1 text-sm text-muted">{t("counter.noForm")}</p>
        ) : !form ? (
          <p role="status" className="mt-1 text-sm text-muted">
            {t("counter.formLoading")}
          </p>
        ) : "error" in form ? (
          <p className="mt-1 text-sm font-semibold text-primary">
            {t(form.error === "notFound" ? "counter.formNotFound" : "counter.formLoadFailed")}
          </p>
        ) : (
          <>
            <p className="mt-1">
              <span className="font-mono text-sm font-bold">{form.data.code}</span>{" "}
              <span className="font-semibold">{form.data.name[lang]}</span>
            </p>
            <p className="text-sm text-muted">
              {payload.fp ? t("counter.formFilled", { pct: payload.fp }) : t("counter.formNotFilled")}
            </p>
            {payload.fp ? (
              <div
                aria-hidden
                className="mt-2 h-2 w-full max-w-sm overflow-hidden rounded-full bg-surface-2 ring-1 ring-line"
              >
                <div className="h-full bg-green" style={{ width: `${payload.fp}%` }} />
              </div>
            ) : null}
            <h4 className="mt-4 font-semibold">{t("counter.officerFields")}</h4>
            <FieldList
              fields={summary.officerFields}
              empty={t("counter.noOfficerFields")}
              icon={<ShieldAlert aria-hidden className="size-4 text-primary" />}
            />
            <h4 className="mt-4 font-semibold">{t("counter.manualFields")}</h4>
            <FieldList
              fields={summary.manualFields}
              empty={t("counter.noManualFields")}
              icon={<Hand aria-hidden className="size-4 text-saffron-ink" />}
            />
          </>
        )}
      </section>

      <VisitOutcome payload={payload} officeId={selectedOfficeId} suggested={suggestedReason(summary)} />
    </article>
  );
}
