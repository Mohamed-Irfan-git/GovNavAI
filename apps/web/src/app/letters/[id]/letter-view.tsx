"use client";

import type { Letter, LocalizedText, Profile } from "@govnav/shared";
import { Download, FilePen, FileText, LoaderCircle, QrCode, RotateCcw, Sparkles, TriangleAlert, UserRound } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { BackLink } from "@/components/nav/back-link";
import { ProcedureJourney } from "@/components/nav/procedure-journey";
import { useI18n } from "@/components/providers/i18n-provider";
import { LANGS, type Lang } from "@/i18n/config";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { getOpenRequestFor, getProfile } from "@/lib/store";

type Stage = "setup" | "writing" | "edit";
const LANG_NAMES: Record<Lang, string> = { si: "සිංහල", ta: "தமிழ்", en: "English" };
const NAME_KEY = { si: "fullNameSi", ta: "fullNameTa", en: "fullNameEn" } as const;

/** Paragraphs as the citizen edits them: separated by an empty line. */
const toText = (parts: string[]) => parts.join("\n\n");
const toParagraphs = (text: string) =>
  text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
const toLines = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

export function LetterView({
  procedureId,
  procedureName,
  offices,
  hasForm = false,
}: {
  procedureId: string;
  procedureName: LocalizedText;
  hasForm?: boolean;
  offices: { id: string; name: LocalizedText }[];
}) {
  const { t, lang } = useI18n();
  const uid = useId();
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const [letterLang, setLetterLang] = useState<Lang>(lang);
  const [purpose, setPurpose] = useState("");
  const [details, setDetails] = useState("");
  const [officeId, setOfficeId] = useState("");
  const [stage, setStage] = useState<Stage>("setup");
  const [error, setError] = useState<string | null>(null);
  const [letter, setLetter] = useState<Letter | null>(null);
  const [recipient, setRecipient] = useState("");
  const [sender, setSender] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [checked, setChecked] = useState(false);
  const [busyPdf, setBusyPdf] = useState(false);

  useEffect(() => {
    void (async () => {
      const p = await getProfile();
      const ready = p?.consentAt && (p.fullNameEn || p.fullNameSi || p.fullNameTa);
      setProfile(ready ? p : null);
      const req = await getOpenRequestFor(procedureId);
      if (req?.purpose) setPurpose((s) => s || req.purpose || "");
    })();
  }, [procedureId]);

  const missingInLang = Boolean(profile && (!profile[NAME_KEY[letterLang]] || !profile.address?.[letterLang]));

  const write = async () => {
    if (!profile || purpose.trim().length < 3) return;
    setStage("writing");
    setError(null);
    try {
      const l = await api.draftLetter({
        procedureId,
        language: letterLang,
        profile,
        purpose: purpose.trim(),
        details: details.trim() || null,
        officeId: officeId || null,
      });
      setLetter(l);
      setRecipient(l.recipient.join("\n"));
      setSender(l.sender.join("\n"));
      setSubject(l.subject);
      setBody(toText(l.body));
      setChecked(false);
      setStage("edit");
    } catch {
      setError(t("letter.failed"));
      setStage("setup");
    }
  };

  const download = async () => {
    if (!letter || !checked) return;
    setBusyPdf(true);
    setError(null);
    const final: Letter = {
      ...letter,
      // The server checks the lengths again (1-5 recipient lines, up to 6 sender lines and paragraphs).
      recipient: toLines(recipient).slice(0, 5) as Letter["recipient"],
      sender: toLines(sender).slice(0, 6) as Letter["sender"],
      subject: subject.trim(),
      body: toParagraphs(body).slice(0, 6) as Letter["body"],
    };
    try {
      const pdf = await api.letterPdf(final);
      const url = URL.createObjectURL(pdf);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${procedureId}-request-letter.pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (err) {
      setError(err instanceof ApiError && err.kind === "bad_input" ? t("letter.tooLong") : t("letter.failed"));
    } finally {
      setBusyPdf(false);
    }
  };

  const inputCls =
    "mt-1 w-full rounded-lg bg-white/70 px-3 py-2 text-base ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-primary";

  const linesField = (key: "recipient" | "from", value: string, set: (v: string) => void) => (
    <div key={key}>
      <label htmlFor={`${uid}-${key}`} className="text-sm font-bold">
        {t(key === "recipient" ? "letter.recipient" : "letter.from")}
      </label>
      <textarea
        id={`${uid}-${key}`}
        lang={letter?.language}
        rows={3}
        value={value}
        onChange={(e) => set(e.target.value)}
        aria-describedby={`${uid}-${key}-hint`}
        className={inputCls}
      />
      <p id={`${uid}-${key}-hint`} className="mt-1 text-xs text-muted">
        {t("letter.linesHint")}
      </p>
    </div>
  );

  return (
    <div className="mx-auto max-w-2xl px-4 py-5">
      <div className="mb-4 flex flex-col gap-2">
        <BackLink fallback={`/procedures/${procedureId}`} className="-ml-2 self-start" />
        <ProcedureJourney procedureId={procedureId} current="letter" hasForm={hasForm} />
      </div>
      <h1 className="flex items-center gap-2 text-2xl font-extrabold">
        <FilePen aria-hidden className="size-6 text-primary" />
        {t("letter.title")}
      </h1>
      <p className="mt-1 text-muted">{t("letter.intro", { procedure: procedureName[lang] })}</p>

      {profile === null && (
        <div className="mt-5 rounded-2xl bg-surface p-4 ring-1 ring-line">
          <p className="font-semibold">{t("letter.needProfile")}</p>
          <Link
            href={`/profile?next=${encodeURIComponent(`/letters/${procedureId}`)}`}
            className="mt-3 inline-flex min-h-12 items-center gap-2 rounded-xl bg-primary-deep px-4 font-bold text-white"
          >
            <UserRound aria-hidden className="size-5" />
            {t("letter.addProfile")}
          </Link>
        </div>
      )}

      {profile && stage !== "edit" && (
        <form
          className="mt-5 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void write();
          }}
        >
          <fieldset>
            <legend className="text-sm font-bold">{t("letter.language")}</legend>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {LANGS.map((l) => (
                <label
                  key={l}
                  lang={l}
                  className={cn(
                    "flex min-h-12 cursor-pointer items-center justify-center rounded-xl font-bold ring-1",
                    letterLang === l ? "bg-primary-deep text-white ring-primary-deep" : "bg-surface ring-line",
                  )}
                >
                  <input
                    type="radio"
                    name={`${uid}-lang`}
                    value={l}
                    checked={letterLang === l}
                    onChange={() => setLetterLang(l)}
                    className="sr-only"
                  />
                  {LANG_NAMES[l]}
                </label>
              ))}
            </div>
          </fieldset>
          {missingInLang && (
            <p role="status" className="flex items-start gap-1.5 rounded-xl bg-saffron/15 p-3 text-sm font-semibold text-ink">
              <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              {t("letter.missingName")}
            </p>
          )}
          <div>
            <label htmlFor={`${uid}-purpose`} className="text-sm font-bold">
              {t("letter.purpose")}
            </label>
            <textarea
              id={`${uid}-purpose`}
              required
              minLength={3}
              maxLength={400}
              rows={2}
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              aria-describedby={`${uid}-purpose-hint`}
              className={inputCls}
            />
            <p id={`${uid}-purpose-hint`} className="mt-1 text-xs text-muted">
              {t("letter.purposeHint")}
            </p>
          </div>
          <div>
            <label htmlFor={`${uid}-details`} className="text-sm font-bold">
              {t("letter.details")}
            </label>
            <textarea
              id={`${uid}-details`}
              maxLength={600}
              rows={2}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              aria-describedby={`${uid}-details-hint`}
              className={inputCls}
            />
            <p id={`${uid}-details-hint`} className="mt-1 text-xs text-muted">
              {t("letter.detailsHint")}
            </p>
          </div>
          {offices.length > 1 && (
            <div>
              <label htmlFor={`${uid}-office`} className="text-sm font-bold">
                {t("letter.office")}
              </label>
              <select
                id={`${uid}-office`}
                value={officeId}
                onChange={(e) => setOfficeId(e.target.value)}
                className={cn(inputCls, "min-h-12")}
              >
                <option value="">{t("letter.officeAuto")}</option>
                {offices.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name[lang]}
                  </option>
                ))}
              </select>
            </div>
          )}
          {error && (
            <p role="alert" className="rounded-xl bg-saffron/15 p-3 text-sm font-semibold">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={stage === "writing" || purpose.trim().length < 3}
            className="flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-gold text-lg font-bold text-ink disabled:opacity-60"
          >
            {stage === "writing" ? (
              <LoaderCircle aria-hidden className="size-5 animate-spin" />
            ) : (
              <Sparkles aria-hidden className="size-5" />
            )}
            {stage === "writing" ? t("letter.writing") : t("letter.write")}
          </button>
        </form>
      )}

      {letter && stage === "edit" && (
        <section className="mt-5 space-y-4" aria-label={t("letter.title")}>
          <p className="flex items-start gap-1.5 rounded-xl bg-gold/15 p-3 text-sm font-semibold">
            <Sparkles aria-hidden className="mt-0.5 size-4 shrink-0" />
            {letter.source === "ai" ? t("letter.sourceAi") : t("letter.sourceTemplate")}
          </p>
          {linesField("recipient", recipient, setRecipient)}
          {linesField("from", sender, setSender)}
          <div>
            <label htmlFor={`${uid}-subject`} className="text-sm font-bold">
              {t("letter.subject")}
            </label>
            <input
              id={`${uid}-subject`}
              lang={letter.language}
              maxLength={160}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className={cn(inputCls, "min-h-12 font-semibold")}
            />
          </div>
          <div>
            <label htmlFor={`${uid}-body`} className="text-sm font-bold">
              {t("letter.body")}
            </label>
            <textarea
              id={`${uid}-body`}
              lang={letter.language}
              rows={12}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              aria-describedby={`${uid}-body-hint`}
              className={inputCls}
            />
            <p id={`${uid}-body-hint`} className="mt-1 text-xs text-muted">
              {t("letter.bodyHint")}
            </p>
          </div>
          <label className="flex min-h-12 items-start gap-3 rounded-xl bg-surface p-3 ring-1 ring-line">
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
              className="mt-0.5 size-6 accent-green"
            />
            <span className="text-sm font-semibold">{t("letter.checked")}</span>
          </label>
          {error && (
            <p role="alert" className="rounded-xl bg-saffron/15 p-3 text-sm font-semibold">
              {error}
            </p>
          )}
          <button
            type="button"
            onClick={() => void download()}
            disabled={
              !checked || busyPdf || !subject.trim() || toParagraphs(body).length === 0 || toLines(recipient).length === 0
            }
            className="flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-primary-deep text-lg font-bold text-white disabled:opacity-50"
          >
            {busyPdf ? <LoaderCircle aria-hidden className="size-5 animate-spin" /> : <Download aria-hidden className="size-5" />}
            {busyPdf ? t("letter.preparing") : t("letter.download")}
          </button>
          <p className="text-sm text-muted">{t("letter.signHint")}</p>
          <button
            type="button"
            onClick={() => setStage("setup")}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-surface font-semibold ring-1 ring-line"
          >
            <RotateCcw aria-hidden className="size-5" />
            {t("letter.again")}
          </button>
          <h2 className="pt-2 text-sm font-bold tracking-wide text-muted uppercase">{t("journey.next")}</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            {hasForm && (
              <Link
                href={`/forms/${procedureId}`}
                className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-gold font-bold text-ink hover:brightness-95"
              >
                <FileText aria-hidden className="size-5" />
                {t("journey.continueTo.form")}
              </Link>
            )}
            <Link
              href={`/visit-pack/${procedureId}`}
              className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-primary font-bold text-white hover:bg-primary-strong"
            >
              <QrCode aria-hidden className="size-5" />
              {t("journey.continueTo.pack")}
            </Link>
          </div>
        </section>
      )}
    </div>
  );
}
