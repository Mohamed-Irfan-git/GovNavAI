"use client";

import type { FillPlan, FillPlanField, Profile } from "@govnav/shared";
import {
  ArrowLeft,
  Check,
  CircleAlert,
  Download,
  FilePen,
  FileText,
  LoaderCircle,
  Lock,
  PenLine,
  Printer,
  QrCode,
  ShieldCheck,
  Sparkles,
  UserRound,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { PdfPreview } from "@/components/form/pdf-preview";
import { BackLink } from "@/components/nav/back-link";
import { ProcedureJourney } from "@/components/nav/procedure-journey";
import { useI18n } from "@/components/providers/i18n-provider";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { annualFactor, deriveValues, formatMoney, parseMoney, selectedOption } from "@/lib/form-values";
import { getOpenRequestFor, getProfile, touchRequest } from "@/lib/store";

type Stage =
  | { kind: "loading" }
  | { kind: "no-form" }
  | { kind: "need-profile" }
  | { kind: "error" }
  | { kind: "edit"; plan: FillPlan }
  | { kind: "preparing"; plan: FillPlan }
  | { kind: "ready"; plan: FillPlan; pdf: Blob; pct: number };

const RUPEES = { en: "Rs", si: "රු.", ta: "ரூ." } as const;

const FILLABLE = new Set(["auto", "confirm", "input", "missing"]);

/** Same rule as the server's planner.filled_percentage (officer sections never count). */
export function filledPct(fields: FillPlanField[], values: Record<string, string>): number {
  const countable = fields.filter((f) => f.status !== "officer" && (!f.optional || values[f.id]?.trim()));
  if (!countable.length) return 0;
  const done = countable.filter((f) => f.status !== "manual" && values[f.id]?.trim()).length;
  return Math.round((100 * done) / countable.length);
}

type FormChoice = { id: string; code: string; name: FillPlan["name"] };

export function FormView({
  procedureId,
  formIds,
  preferred = null,
}: {
  procedureId: string;
  formIds: string[];
  /** ?form=<id>: which of the procedure's forms to open (e.g. from a checklist item). */
  preferred?: string | null;
}) {
  const { t, lang } = useI18n();
  const uid = useId();
  const [stage, setStage] = useState<Stage>({ kind: "loading" });
  const [values, setValues] = useState<Record<string, string>>({});
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [confirmAll, setConfirmAll] = useState(false);
  const [formId, setFormId] = useState<string | null>(null);
  const [choices, setChoices] = useState<FormChoice[]>([]);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  // Where focus goes after the screen changes (WCAG 2.4.3): the ready screen's heading, or
  // back to the preview button. Set only by the citizen's own actions, never on first load.
  const focusNext = useRef<"ready" | "preview" | null>(null);
  const readyHeading = useRef<HTMLHeadingElement>(null);
  const previewButton = useRef<HTMLButtonElement>(null);

  useEffect(() => () => {
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
  }, [pdfUrl]);

  const load = useCallback(async () => {
    const profile: Profile | undefined = await getProfile();
    if (!profile?.consentAt || !(profile.fullNameEn || profile.fullNameSi || profile.fullNameTa)) {
      setStage({ kind: "need-profile" });
      return;
    }
    // The procedure's forms that have a reviewed form map; open the requested one, else the first.
    const maps = await Promise.all(formIds.map((id) => api.form(id).catch(() => null)));
    const mapped: FormChoice[] = maps.flatMap((m) => (m ? [{ id: m.id, code: m.code, name: m.name }] : []));
    const chosen = mapped.find((m) => m.id === preferred)?.id ?? mapped[0]?.id ?? null;
    setChoices(mapped);
    if (!chosen) {
      setStage({ kind: "no-form" });
      return;
    }
    setFormId(chosen);
    const request = await getOpenRequestFor(procedureId);
    try {
      const plan = await api.planForm(chosen, {
        profile,
        language: lang,
        purposeHint: request?.purpose ?? null,
        inputs: request?.filledValues ?? {},
      });
      const initial: Record<string, string> = {};
      plan.fields.forEach((f) => f.value && (initial[f.id] = f.value));
      setValues(initial);
      setChecked(new Set());
      setConfirmAll(false);
      setStage({ kind: "edit", plan });
    } catch {
      setStage({ kind: "error" });
    }
  }, [formIds, lang, procedureId, preferred]);

  useEffect(() => {
    const target = focusNext.current;
    if (target === "ready" && stage.kind === "ready") readyHeading.current?.focus();
    else if (target === "preview" && stage.kind === "edit") previewButton.current?.focus();
    else return;
    focusNext.current = null;
  }, [stage.kind]);

  useEffect(() => {
    // Deferred so state updates happen after mount, not in the effect body.
    queueMicrotask(() => void load());
  }, [load]);

  const plan = stage.kind === "edit" || stage.kind === "preparing" || stage.kind === "ready" ? stage.plan : null;
  const fields = useMemo(() => plan?.fields ?? [], [plan]);
  // What the form will show: the citizen's values, with copies and totals worked out.
  const shown = useMemo(() => deriveValues(fields, values), [fields, values]);
  const pct = filledPct(fields, shown);
  const needsCheck = fields.filter((f) => f.status === "confirm" && shown[f.id]?.trim() && !checked.has(f.id));
  const autoCount = fields.filter((f) => f.status === "auto" && f.source !== "citizen").length;
  const citizenCount = fields.filter((f) => f.status !== "officer" && f.status !== "manual").length;
  const officerCount = fields.filter((f) => f.status === "officer").length;

  const setValue = (id: string, v: string) => {
    setValues((s) => ({ ...s, [id]: v }));
    setChecked((s) => new Set(s).add(id)); // the citizen wrote it: counts as checked
  };

  const preview = async () => {
    if (!plan || !formId || stage.kind === "preparing") return;
    setStage({ kind: "preparing", plan });
    const printable = Object.fromEntries(
      fields
        .filter((f) => FILLABLE.has(f.status) && shown[f.id]?.trim())
        .map((f) => [f.id, shown[f.id]!.trim()]),
    );
    try {
      const pdf = await api.fillForm(formId, printable, lang);
      const inputs = Object.fromEntries(fields.filter((f) => f.status === "input" || f.source === "citizen").map((f) => [f.id, values[f.id] ?? ""]));
      await touchRequest(procedureId, lang, {
        formId,
        formFilledPct: pct,
        manualSteps: plan.manualSteps ?? [],
        filledValues: inputs, // kept on this phone only, to resume later
        status: "form_ready",
      });
      setPdfUrl(URL.createObjectURL(pdf));
      focusNext.current = "ready";
      setStage({ kind: "ready", plan, pdf, pct });
    } catch {
      setStage({ kind: "error" });
    }
  };

  // Every state keeps one page heading, so screen-reader users always know where they are.
  const pageTitle = <h1 className="sr-only">{t("form.title")}</h1>;
  // Back to wherever the citizen came from, and the service's other steps (letter, visit pack).
  const topNav = (
    <div className="mb-4 flex flex-col gap-2 text-left">
      <BackLink fallback={`/procedures/${procedureId}`} className="-ml-2 self-start" />
      <ProcedureJourney procedureId={procedureId} current="form" hasForm={formIds.length > 0} />
    </div>
  );
  if (stage.kind === "loading")
    return (
      <div className="p-6">
        {pageTitle}
        {topNav}
        <p className="flex items-center gap-2 text-muted" role="status">
          <LoaderCircle aria-hidden className="size-4 animate-spin" />
          {t("common.loading")}
        </p>
      </div>
    );
  if (stage.kind === "no-form")
    return (
      <div className="p-6">
        {pageTitle}
        {topNav}
        <p>{t("form.noForm")}</p>
      </div>
    );
  if (stage.kind === "error")
    return (
      <div className="p-6">
        {pageTitle}
        {topNav}
        <p role="alert">{t("form.error")}</p>
        <button type="button" onClick={() => void load()} className="mt-3 min-h-12 rounded-xl bg-primary px-4 font-semibold text-white">
          {t("chat.retry")}
        </button>
      </div>
    );
  if (stage.kind === "need-profile")
    return (
      <div className="mx-auto max-w-xl px-4 py-8 text-center">
        {pageTitle}
        {topNav}
        <UserRound aria-hidden className="mx-auto size-10 text-primary" />
        <p className="mt-3 text-lg">{t("form.needProfile")}</p>
        <Link
          href={`/profile?next=${encodeURIComponent(`/forms/${procedureId}`)}`}
          className="mt-4 inline-flex min-h-12 items-center rounded-xl bg-primary px-5 font-semibold text-white"
        >
          {t("form.addProfile")}
        </Link>
      </div>
    );

  const p = stage.plan;

  // ---- Ready to print ------------------------------------------------------------
  if (stage.kind === "ready") {
    const url = pdfUrl ?? "";
    const markers = p.fields
      .filter((f) => f.status === "manual")
      .map((f) => ({ field: f, label: f.number ? `${f.number}` : f.label[lang] }));
    return (
      <div className="min-h-dvh bg-primary-deep pb-6 text-white">
        <div className="mx-auto max-w-2xl px-4 py-4">
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => {
                focusNext.current = "preview";
                setStage({ kind: "edit", plan: p });
              }}
              className="flex min-h-12 items-center gap-1 rounded-xl px-2 text-sm font-semibold text-white/90 hover:bg-white/10"
            >
              <ArrowLeft aria-hidden className="size-4" />
              {t("form.back")}
            </button>
            <h1 ref={readyHeading} tabIndex={-1} className="text-lg font-extrabold focus:outline-none">
              {t("form.readyTitle")}
            </h1>
            <span className="rounded-full bg-green px-3 py-1 text-sm font-bold">{t("form.filledBadge", { pct: stage.pct })}</span>
          </div>
          <div className="mt-4">
            <PdfPreview pdf={stage.pdf} markers={markers} fallback={t("form.previewFallback")} label={t("form.previewAlt")} />
          </div>
          {p.manualSteps && p.manualSteps.length > 0 && (
            <ul className="mt-4 space-y-2">
              {p.manualSteps.map((s) => (
                <li key={s.en} className="flex items-start gap-2 rounded-xl bg-saffron p-3 text-sm font-semibold text-ink">
                  <PenLine aria-hidden className="mt-0.5 size-4 shrink-0" />
                  {s[lang]}
                </li>
              ))}
            </ul>
          )}
          <div className="mt-4 grid grid-cols-[auto_1fr] gap-2">
            <button
              type="button"
              aria-label={t("form.print")}
              onClick={() => window.open(url, "_blank", "noopener")}
              className="flex size-14 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/25"
            >
              <Printer aria-hidden className="size-5" />
            </button>
            <a
              href={url}
              download={`${p.formId}-filled.pdf`}
              className="flex min-h-14 items-center justify-center gap-2 rounded-xl bg-gold text-lg font-bold text-ink"
            >
              <Download aria-hidden className="size-5" />
              {t("form.download")}
            </a>
          </div>
          <h2 className="mt-6 text-sm font-bold tracking-wide text-white/80 uppercase">{t("journey.next")}</h2>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <Link
              href={`/letters/${procedureId}`}
              className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-white/10 font-semibold ring-1 ring-white/25"
            >
              <FilePen aria-hidden className="size-5" />
              {t("letter.open")}
            </Link>
            <Link
              href={`/visit-pack/${procedureId}`}
              className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-white/10 font-semibold ring-1 ring-white/25"
            >
              <QrCode aria-hidden className="size-5" />
              {t("form.visitPack")}
            </Link>
          </div>
          <Link
            href={`/procedures/${procedureId}`}
            className="mt-2 flex min-h-12 items-center justify-center gap-2 rounded-xl font-semibold text-white/90 underline-offset-2 hover:underline"
          >
            <ArrowLeft aria-hidden className="size-4" />
            {t("journey.backTo.service")}
          </Link>
          <p className="mt-4 text-center text-xs text-white/70">{t("app.limits")}</p>
        </div>
      </div>
    );
  }

  // ---- Edit / confirm ------------------------------------------------------------
  const fieldLabel = (f: FillPlanField) => (
    <>
      {f.number && <span className="mr-1 text-primary">{f.number}.</span>}
      {f.label[lang]}
    </>
  );

  const renderChoice = (f: FillPlanField, id: string) => {
    const current = selectedOption(f, values[f.id])?.value;
    return (
      <li key={f.id} className="rounded-2xl bg-surface p-3 ring-1 ring-line">
        <fieldset aria-describedby={f.hint ? `${id}-hint` : undefined}>
          <legend className="text-xs font-bold tracking-wide text-muted uppercase">{fieldLabel(f)}</legend>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {(f.options ?? []).map((o) => (
              <label
                key={o.value}
                className={cn(
                  "flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl px-3 font-bold ring-1",
                  current === o.value ? "bg-primary-deep text-white ring-primary-deep" : "bg-white/70 ring-line",
                )}
              >
                <input
                  type="radio"
                  name={id}
                  value={o.value}
                  checked={current === o.value}
                  onChange={() => setValue(f.id, o.value)}
                  className="sr-only"
                />
                {o.label[lang]}
              </label>
            ))}
          </div>
          {f.hint && (
            <p id={`${id}-hint`} className="mt-2 text-xs text-muted">
              {f.hint[lang]}
            </p>
          )}
        </fieldset>
      </li>
    );
  };

  const renderDerived = (f: FillPlanField, id: string, v: string) => {
    const factor = annualFactor(fields, values);
    const amount = parseMoney(v);
    return (
      <li key={f.id} className={cn("rounded-2xl p-3", v ? "bg-green/6 ring-1 ring-green/40" : "bg-surface ring-1 ring-line")}>
        <p className="text-xs font-bold tracking-wide text-muted uppercase">{fieldLabel(f)}</p>
        <output id={id} aria-live="polite" className="mt-1 block min-h-8 text-lg font-bold">
          {v ? `${RUPEES[lang]} ${v}` : "—"}
        </output>
        <p className="mt-1 text-xs text-muted">
          {t("form.derived")}
          {f.sumOf && amount !== null && factor !== 1 && <> · {t("form.perYear", { amount: formatMoney(amount * factor) })}</>}
        </p>
        {f.hint && <p className="mt-1 text-xs text-muted">{f.hint[lang]}</p>}
      </li>
    );
  };

  const renderField = (f: FillPlanField) => {
    const id = `${uid}-${f.id}`;
    const v = shown[f.id] ?? "";
    if (f.type === "choice") return renderChoice(f, id);
    if (f.copyOf || f.sumOf) return renderDerived(f, id, v);
    const isChecked = checked.has(f.id);
    const tone =
      f.status === "manual"
        ? "border-2 border-dashed border-saffron bg-saffron/8"
        : f.status === "confirm" && v && !isChecked
          ? "bg-gold/15 ring-2 ring-gold"
          : f.status === "missing" && !v
            ? "bg-surface ring-2 ring-saffron/60"
            : (f.status === "auto" && f.source !== "citizen") || (f.status === "confirm" && isChecked)
              ? "bg-green/6 ring-1 ring-green/40"
              : "bg-surface ring-1 ring-line";
    return (
      <li key={f.id} className={cn("rounded-2xl p-3", tone)}>
        <label htmlFor={id} className="flex items-start justify-between gap-2 text-xs font-bold tracking-wide text-muted uppercase">
          <span>
            {f.number && <span className="mr-1 text-primary">{f.number}.</span>}
            {f.label[lang]}
          </span>
          {f.optional && <span className="shrink-0 font-semibold normal-case">{t("form.optional")}</span>}
        </label>
        {f.status === "manual" ? (
          <p className="mt-1 flex items-start gap-1.5 font-semibold text-saffron-ink">
            <PenLine aria-hidden className="mt-0.5 size-4 shrink-0" />
            {f.hint?.[lang] ?? t("form.byHand")}
          </p>
        ) : (
          <>
            {f.type === "multiline" ? (
              <textarea
                id={id}
                rows={2}
                value={v}
                maxLength={f.maxChars ?? 400}
                placeholder={t("form.typeHere")}
                onChange={(e) => setValue(f.id, e.target.value)}
                aria-describedby={`${id}-status`}
                className="mt-1 w-full rounded-lg bg-white/70 px-3 py-2 text-base focus:outline-none focus:ring-2 focus:ring-primary"
              />
            ) : (
              <input
                id={id}
                value={v}
                maxLength={f.maxChars ?? 400}
                placeholder={t("form.typeHere")}
                inputMode={f.type === "money" ? "numeric" : f.type === "nic" ? "text" : undefined}
                onChange={(e) => setValue(f.id, e.target.value)}
                aria-describedby={`${id}-status`}
                className={cn(
                  "mt-1 min-h-12 w-full rounded-lg bg-white/70 px-3 text-base focus:outline-none focus:ring-2 focus:ring-primary",
                  f.type === "nic" && "font-mono",
                )}
              />
            )}
            <div id={`${id}-status`} className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
              {f.status === "auto" && f.source !== "citizen" && (
                <span className="flex items-center gap-1 font-semibold text-green">
                  <Lock aria-hidden className="size-3" />
                  {t("form.fromProfile")}
                </span>
              )}
              {f.status === "missing" && !v && (
                <Link href="/profile" className="flex min-h-12 items-center gap-1 font-semibold text-saffron-ink underline">
                  <CircleAlert aria-hidden className="size-3.5" />
                  {t("form.missing")} · {t("form.editProfile")}
                </Link>
              )}
              {f.status === "confirm" && v && (
                isChecked ? (
                  <span className="flex items-center gap-1 font-semibold text-green">
                    <Check aria-hidden className="size-3.5" />
                    {t("form.checked")}
                  </span>
                ) : (
                  <>
                    <span className="flex items-center gap-1 font-semibold text-primary-deep">
                      <Sparkles aria-hidden className="size-3.5" />
                      {t("form.checkThis")}
                    </span>
                    <button
                      type="button"
                      onClick={() => setChecked((s) => new Set(s).add(f.id))}
                      className="ml-auto min-h-12 rounded-lg bg-green px-3 font-bold text-white"
                    >
                      {t("form.looksRight")}
                    </button>
                  </>
                )
              )}
              {f.hint && <span className="w-full text-muted">{f.hint[lang]}</span>}
            </div>
          </>
        )}
      </li>
    );
  };

  // One list in the paper form's own order. Fields never move while the citizen types:
  // moving them re-created the input and lost focus after the first character.
  const visible = p.fields.filter((f) => f.status !== "officer");
  return (
    <div className="mx-auto max-w-2xl px-4 py-5">
      {pageTitle}
      {topNav}
      {choices.length > 1 && (
        <nav aria-label={t("form.chooseForm")} className="mb-4">
          <p className="mb-2 text-sm font-semibold text-muted">{t("form.chooseForm")}</p>
          <ul className="flex flex-wrap gap-2">
            {choices.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/forms/${procedureId}?form=${encodeURIComponent(c.id)}`}
                  aria-current={c.id === formId ? "page" : undefined}
                  className={cn(
                    "inline-flex min-h-12 items-center rounded-2xl px-3 text-sm font-semibold ring-1",
                    c.id === formId ? "bg-primary text-white ring-primary" : "bg-surface text-primary ring-line",
                  )}
                >
                  {c.code} · {c.name[lang]}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
      {/* Form locator card */}
      <section className="flex gap-4 rounded-2xl bg-surface p-4 ring-1 ring-line">
        <span className="flex h-20 w-16 shrink-0 flex-col items-center justify-end rounded-lg bg-primary-deep pb-2 text-xs font-bold text-gold">
          <FileText aria-hidden className="mb-2 size-6 text-white" />
          PDF
        </span>
        <div className="min-w-0">
          <p className="font-extrabold">
            {p.code} · {p.name[lang]}
          </p>
          <p className="text-sm text-muted" lang={lang === "si" ? "en" : "si"}>
            {p.name[lang === "si" ? "en" : "si"]}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5 text-xs font-bold">
            {p.verifiedYear && (
              <span className="flex items-center gap-1 rounded-full bg-green/12 px-2 py-0.5 text-green">
                <ShieldCheck aria-hidden className="size-3" />
                {t("form.verified", { year: p.verifiedYear }).toUpperCase()}
              </span>
            )}
            <span className="rounded-full bg-surface-2 px-2 py-0.5">{t("form.pages", { count: p.pageCount })}</span>
            {p.demoData && <span className="rounded-full bg-saffron/15 px-2 py-0.5 text-saffron-ink">{t("chat.sampleData")}</span>}
          </div>
          {formId && (
            <a href={api.blankFormUrl(formId)} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-sm font-semibold text-primary underline">
              {t("form.openBlank")}
            </a>
          )}
        </div>
      </section>

      <div className="mt-5 mb-2 flex items-baseline justify-between">
        <h2 className="text-sm font-bold tracking-wide text-muted uppercase">{t("form.autofill")}</h2>
        <span className="text-sm font-semibold text-green">{t("form.autofilled", { done: autoCount, total: citizenCount })}</span>
      </div>

      <ul className="space-y-2.5">
        {visible.map((f) => renderField(f))}
      </ul>

      {officerCount > 0 && (
        <p className="mt-3 flex items-center gap-1.5 rounded-xl bg-surface-2 p-3 text-sm text-muted">
          <ShieldCheck aria-hidden className="size-4" />
          {t("form.officerOnly", { count: officerCount })}
        </p>
      )}

      <div className="sticky bottom-16 mt-5 rounded-2xl bg-bg/95 pt-2 pb-3 backdrop-blur lg:bottom-0">
        <label className="flex min-h-12 items-start gap-3 rounded-xl bg-surface p-3 ring-1 ring-line">
          <input
            type="checkbox"
            checked={confirmAll}
            onChange={(e) => setConfirmAll(e.target.checked)}
            className="mt-0.5 size-6 accent-green"
          />
          <span className="text-sm font-semibold">{t("form.confirmAll")}</span>
        </label>
        {needsCheck.length > 0 && <p className="mt-2 text-sm font-semibold text-saffron-ink">{t("form.confirmFirst")}</p>}
        {/* Not disabled while preparing, so keyboard focus stays on it until the ready screen takes it. */}
        <button
          ref={previewButton}
          type="button"
          disabled={!confirmAll || needsCheck.length > 0}
          aria-busy={stage.kind === "preparing"}
          onClick={() => void preview()}
          className="mt-2 flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-primary-deep text-lg font-bold text-white disabled:opacity-50 aria-busy:opacity-80"
        >
          {stage.kind === "preparing" ? <LoaderCircle aria-hidden className="size-5 animate-spin" /> : null}
          {stage.kind === "preparing" ? t("form.preparing") : `${t("form.preview")} · ${pct}%`}
        </button>
        <p role="status" className="sr-only">
          {stage.kind === "preparing" ? t("form.preparing") : ""}
        </p>
      </div>
    </div>
  );
}
