"use client";

import { AlertTriangle, Quote, RefreshCcw, ScanEye } from "lucide-react";
import { useId, type ReactNode } from "react";
import { useI18n } from "@/components/providers/i18n-provider";
import type { MessageKey } from "@/i18n/dictionaries";
import { cn } from "@/lib/cn";
import {
  citationLabel,
  citationsFor,
  getPath,
  isChanged,
  issuePath,
  isTranscriptCitation,
  LANG_ORDER,
  missingLangs,
  toCount,
} from "@/lib/editor";
import { fieldDomId, useDraftEditor } from "./editor-context";

const inputClass =
  "min-h-11 w-full rounded-lg bg-surface px-3 py-2 text-sm ring-1 ring-line focus:ring-2 focus:ring-primary focus:outline-none disabled:bg-surface-2 disabled:text-muted";

const LANG_LABEL = { en: "lang.enFull", si: "lang.siFull", ta: "lang.taFull" } as const satisfies Record<string, MessageKey>;

/** Validation messages that sit at or inside `path`. */
function useFieldIssues(path: string): string[] {
  const { issues } = useDraftEditor();
  return issues
    .filter((i) => {
      const p = issuePath(i.loc);
      return p === path || p.startsWith(`${path}.`) || p.startsWith(`${path}[`);
    })
    .map((i) => {
      const p = issuePath(i.loc);
      return p === path ? i.msg : `${p.slice(path.length).replace(/^\./, "")}: ${i.msg}`;
    });
}

/** Citation chips, a "changed" badge and validation messages for one record field. */
export function FieldMeta({ path }: { path: string }) {
  const { t } = useI18n();
  const { record, live, citations, showCitation } = useDraftEditor();
  const cites = citationsFor(citations, path);
  const changed = isChanged(record, live, path);
  const issues = useFieldIssues(path);

  return (
    <div className="mt-1.5 flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {changed && live && (
          <span className="inline-flex items-center gap-1 rounded-full bg-gold/25 px-2 py-0.5 text-xs font-bold text-ink">
            <RefreshCcw aria-hidden className="size-3" />
            {t("editor.changed")}
          </span>
        )}
        {cites.map((c, i) =>
          isTranscriptCitation(c) ? (
            // Checked only against the AI's own reading of a scan: not the same as a text-layer match.
            <button
              key={`${c.field}-${i}`}
              type="button"
              onClick={() => showCitation(c)}
              title={`${t("editor.scanQuote")}: ${c.quote}`}
              className="inline-flex min-h-8 max-w-full items-center gap-1 rounded-full border border-dashed border-saffron bg-saffron/15 px-2.5 text-left text-xs font-semibold text-saffron-ink hover:bg-saffron/20 focus-visible:ring-2 focus-visible:ring-saffron focus-visible:outline-none"
            >
              <ScanEye aria-hidden className="size-3 shrink-0" />
              <span className="sr-only">{t("editor.scanQuote")}: </span>
              <span className="truncate">{citationLabel(c)}</span>
            </button>
          ) : (
            <button
              key={`${c.field}-${i}`}
              type="button"
              onClick={() => showCitation(c)}
              title={c.quote}
              className="inline-flex min-h-8 max-w-full items-center gap-1 rounded-full bg-green/10 px-2.5 text-left text-xs font-semibold text-green ring-1 ring-green/30 hover:bg-green/15 focus-visible:ring-2 focus-visible:ring-green focus-visible:outline-none"
            >
              <Quote aria-hidden className="size-3 shrink-0" />
              <span className="truncate">{citationLabel(c)}</span>
            </button>
          ),
        )}
        {cites.length === 0 && (changed || !live) && (
          <span className="inline-flex items-center gap-1 rounded-full bg-saffron/15 px-2 py-0.5 text-xs font-bold text-saffron-ink">
            <AlertTriangle aria-hidden className="size-3" />
            {t("editor.noSource")}
          </span>
        )}
        {cites.length === 0 && !changed && live && (
          <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs text-muted ring-1 ring-line">{t("editor.fromLive")}</span>
        )}
      </div>
      {issues.map((msg, i) => (
        <p key={i} className="text-xs font-semibold text-primary">
          {msg}
        </p>
      ))}
    </div>
  );
}

/** A labelled group for one record field, targetable from the validation summary. */
export function FieldGroup({
  path,
  label,
  hint,
  children,
  meta = true,
}: {
  path: string;
  label: string;
  hint?: string;
  children: ReactNode;
  meta?: boolean;
}) {
  return (
    <div id={fieldDomId(path)} tabIndex={-1} className="scroll-mt-24 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-gold">
      {label && <div className="text-sm font-bold text-ink">{label}</div>}
      {hint && <p className="text-xs text-muted">{hint}</p>}
      <div className="mt-1.5">{children}</div>
      {meta && <FieldMeta path={path} />}
    </div>
  );
}

/** Text in all three languages (English, Sinhala, Tamil). */
export function L10nField({
  path,
  label,
  multiline = false,
  hint,
  meta = true,
}: {
  path: string;
  label: string;
  multiline?: boolean;
  hint?: string;
  meta?: boolean;
}) {
  const { t } = useI18n();
  const uid = useId();
  const { record, update, readOnly } = useDraftEditor();
  const value = getPath(record, path);
  const missing = missingLangs(value);
  return (
    <FieldGroup path={path} label={label} hint={hint} meta={meta}>
      <div className="grid gap-2">
        {LANG_ORDER.map((l) => {
          const id = `${uid}-${l}`;
          const text = String(getPath(record, `${path}.${l}`) ?? "");
          // Screen readers hear "Fee details (Sinhala)", not a page full of identical "Sinhala" fields.
          const name = label ? `${label} (${t(LANG_LABEL[l])})` : undefined;
          return (
            <div key={l} className="grid gap-1 sm:grid-cols-[6.5rem_1fr] sm:items-start">
              <label htmlFor={id} className="pt-2 text-xs font-semibold text-muted">
                {t(LANG_LABEL[l])}
              </label>
              {multiline ? (
                <textarea
                  id={id}
                  lang={l}
                  aria-label={name}
                  rows={3}
                  value={text}
                  disabled={readOnly}
                  onChange={(e) => update(`${path}.${l}`, e.target.value)}
                  className={cn(inputClass, "resize-y")}
                />
              ) : (
                <input
                  id={id}
                  lang={l}
                  aria-label={name}
                  value={text}
                  disabled={readOnly}
                  onChange={(e) => update(`${path}.${l}`, e.target.value)}
                  className={inputClass}
                />
              )}
            </div>
          );
        })}
      </div>
      {missing.length > 0 && missing.length < 3 && (
        <p className="mt-1 text-xs text-saffron-ink">
          {t("editor.missingLangs", { langs: missing.map((l) => t(LANG_LABEL[l])).join(", ") })}
        </p>
      )}
    </FieldGroup>
  );
}

export function TextField({ path, label, hint }: { path: string; label: string; hint?: string }) {
  const uid = useId();
  const { record, update, readOnly } = useDraftEditor();
  return (
    <FieldGroup path={path} label={label} hint={hint} meta={false}>
      <label htmlFor={uid} className="sr-only">
        {label}
      </label>
      <input
        id={uid}
        value={String(getPath(record, path) ?? "")}
        disabled={readOnly}
        onChange={(e) => update(path, e.target.value)}
        className={inputClass}
      />
    </FieldGroup>
  );
}

/** A whole number of days or rupees; blank means "not stated". */
export function CountField({ path, label }: { path: string; label: string }) {
  const uid = useId();
  const { record, update, readOnly } = useDraftEditor();
  const value = getPath(record, path);
  return (
    <FieldGroup path={path} label={label}>
      <label htmlFor={uid} className="sr-only">
        {label}
      </label>
      <input
        id={uid}
        inputMode="numeric"
        pattern="[0-9]*"
        value={typeof value === "number" ? String(value) : ""}
        disabled={readOnly}
        onChange={(e) => update(path, toCount(e.target.value))}
        className={cn(inputClass, "max-w-40")}
      />
    </FieldGroup>
  );
}

export function CheckField({ path, label, meta = true }: { path: string; label: string; meta?: boolean }) {
  const uid = useId();
  const { record, update, readOnly } = useDraftEditor();
  return (
    <div id={fieldDomId(path)} tabIndex={-1} className="focus:outline-none">
      <label htmlFor={uid} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-semibold">
        <input
          id={uid}
          type="checkbox"
          className="size-5 accent-primary"
          checked={getPath(record, path) === true}
          disabled={readOnly}
          onChange={(e) => update(path, e.target.checked)}
        />
        {label}
      </label>
      {meta && <FieldMeta path={path} />}
    </div>
  );
}

export function SelectField({
  path,
  label,
  options,
}: {
  path: string;
  label: string;
  options: { value: string; label: string }[];
}) {
  const { t } = useI18n();
  const uid = useId();
  const { record, update, readOnly } = useDraftEditor();
  const value = getPath(record, path);
  return (
    <FieldGroup path={path} label={label}>
      <label htmlFor={uid} className="sr-only">
        {label}
      </label>
      <select
        id={uid}
        value={typeof value === "string" ? value : ""}
        disabled={readOnly}
        onChange={(e) => update(path, e.target.value || null)}
        className={inputClass}
      >
        <option value="">{t("editor.choose")}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </FieldGroup>
  );
}

/** A list of short strings, one per line (synonyms, form ids). */
export function LinesField({ path, label, hint }: { path: string; label: string; hint?: string }) {
  const uid = useId();
  const { record, update, readOnly } = useDraftEditor();
  const value = getPath(record, path);
  const lines = Array.isArray(value) ? value.map(String) : [];
  return (
    <FieldGroup path={path} label={label} hint={hint}>
      <label htmlFor={uid} className="sr-only">
        {label}
      </label>
      <textarea
        id={uid}
        rows={Math.min(Math.max(lines.length + 1, 3), 10)}
        value={lines.join("\n")}
        disabled={readOnly}
        onChange={(e) => update(path, e.target.value.split("\n"))}
        className={cn(inputClass, "resize-y font-mono")}
      />
    </FieldGroup>
  );
}
