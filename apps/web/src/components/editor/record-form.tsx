"use client";

import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { useI18n } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import type { MessageKey } from "@/i18n/dictionaries";
import { emptyL10n, getPath, moveItem, newDocumentId } from "@/lib/editor";
import { useDraftEditor } from "./editor-context";
import { CheckField, CountField, FieldGroup, L10nField, LinesField, SelectField, TextField } from "./fields";

export const CATEGORIES = [
  "civil-registration",
  "identity",
  "land-property",
  "welfare-certificates",
  "licensing",
] as const;
export const OFFICE_TYPES = ["GN", "DS", "DISTRICT", "RGD", "DRP", "LAND_REGISTRY", "OTHER"] as const;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl bg-surface p-4 ring-1 ring-line">
      <h3 className="mb-3 text-base font-extrabold text-primary-deep">{title}</h3>
      <div className="grid gap-5">{children}</div>
    </section>
  );
}

/** Move up / move down / remove buttons for one list item. */
function ItemControls({ list, index, count, label }: { list: string; index: number; count: number; label: string }) {
  const { t } = useI18n();
  const { record, setList, readOnly } = useDraftEditor();
  if (readOnly) return null;
  const items = (getPath(record, list) as unknown[] | undefined) ?? [];
  const move = (to: number) =>
    setList(list, moveItem(items, index, to), (j) => (j === index ? to : j === to ? index : j));
  const remove = () =>
    setList(
      list,
      items.filter((_, j) => j !== index),
      (j) => (j === index ? null : j > index ? j - 1 : j),
    );
  const btn =
    "inline-flex size-11 items-center justify-center rounded-lg text-ink ring-1 ring-line hover:bg-surface-2 disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none";
  return (
    <div className="flex gap-1.5">
      <button type="button" className={btn} disabled={index === 0} onClick={() => move(index - 1)} aria-label={`${t("editor.moveUp")}: ${label}`}>
        <ArrowUp aria-hidden className="size-4" />
      </button>
      <button type="button" className={btn} disabled={index === count - 1} onClick={() => move(index + 1)} aria-label={`${t("editor.moveDown")}: ${label}`}>
        <ArrowDown aria-hidden className="size-4" />
      </button>
      <button type="button" className={`${btn} text-primary`} onClick={remove} aria-label={`${t("editor.remove")}: ${label}`}>
        <Trash2 aria-hidden className="size-4" />
      </button>
    </div>
  );
}

function Documents() {
  const { t } = useI18n();
  const { record, setList, readOnly } = useDraftEditor();
  const docs = (getPath(record, "requiredDocuments") as Record<string, unknown>[] | undefined) ?? [];
  const add = () => {
    const id = newDocumentId(docs.map((d) => String(d.id ?? "")));
    setList("requiredDocuments", [...docs, { id, name: emptyL10n() }], (j) => j);
  };
  return (
    <Section title={t("editor.requiredDocuments")}>
      <FieldGroup path="requiredDocuments" label={t("editor.requiredDocuments")} meta={false}>
        <ol className="grid gap-4">
          {docs.map((_, i) => {
            const base = `requiredDocuments[${i}]`;
            const label = t("editor.documentN", { n: i + 1 });
            return (
              <li key={i} className="rounded-xl bg-surface-2/60 p-3 ring-1 ring-line">
                <div className="mb-2 flex items-start justify-between gap-2">
                  <span className="pt-2 text-sm font-extrabold">{label}</span>
                  <ItemControls list="requiredDocuments" index={i} count={docs.length} label={label} />
                </div>
                <FieldGroup path={base} label="" meta>
                  <div className="grid gap-3">
                    <L10nField path={`${base}.name`} label={t("editor.docName")} meta={false} />
                    <L10nField path={`${base}.note`} label={t("editor.docNote")} meta={false} />
                    <L10nField path={`${base}.conditional`} label={t("editor.docConditional")} meta={false} />
                    <div className="grid gap-3 sm:grid-cols-2">
                      <TextField path={`${base}.id`} label={t("editor.docId")} />
                      <TextField path={`${base}.formId`} label={t("editor.formId")} />
                    </div>
                    <CheckField path={`${base}.aiCanPrefill`} label={t("editor.aiCanPrefill")} meta={false} />
                  </div>
                </FieldGroup>
              </li>
            );
          })}
        </ol>
      </FieldGroup>
      {!readOnly && (
        <Button variant="secondary" onClick={add} className="justify-self-start">
          <Plus aria-hidden className="size-4" />
          {t("editor.addDocument")}
        </Button>
      )}
    </Section>
  );
}

function Steps() {
  const { t } = useI18n();
  const { record, setList, readOnly } = useDraftEditor();
  const steps = (getPath(record, "steps") as unknown[] | undefined) ?? [];
  return (
    <Section title={t("editor.steps")}>
      <ol className="grid gap-4">
        {steps.map((_, i) => {
          const label = t("editor.stepN", { n: i + 1 });
          return (
            <li key={i} className="rounded-xl bg-surface-2/60 p-3 ring-1 ring-line">
              <div className="mb-1 flex justify-end">
                <ItemControls list="steps" index={i} count={steps.length} label={label} />
              </div>
              <L10nField path={`steps[${i}]`} label={label} multiline />
            </li>
          );
        })}
      </ol>
      {!readOnly && (
        <Button
          variant="secondary"
          className="justify-self-start"
          onClick={() => setList("steps", [...steps, emptyL10n()], (j) => j)}
        >
          <Plus aria-hidden className="size-4" />
          {t("editor.addStep")}
        </Button>
      )}
    </Section>
  );
}

/** The structured editor for every field of the procedure record. */
export function RecordForm() {
  const { t } = useI18n();
  const catLabel = (c: (typeof CATEGORIES)[number]) => t(`editor.cat.${c}` as MessageKey);
  const officeLabel = (o: (typeof OFFICE_TYPES)[number]) => t(`editor.office.${o}` as MessageKey);
  return (
    <div className="grid gap-4">
      <Section title={t("editor.basics")}>
        <L10nField path="name" label={t("editor.name")} />
        <L10nField path="summary" label={t("editor.summary")} multiline />
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField path="category" label={t("editor.category")} options={CATEGORIES.map((c) => ({ value: c, label: catLabel(c) }))} />
          <SelectField
            path="officeType"
            label={t("editor.officeType")}
            options={OFFICE_TYPES.map((o) => ({ value: o, label: officeLabel(o) }))}
          />
        </div>
        <L10nField path="officeFlow" label={t("editor.officeFlow")} multiline />
      </Section>

      <Section title={t("editor.fee")}>
        <div className="grid gap-4 sm:grid-cols-2">
          <CountField path="fee.amountLkr" label={t("editor.amountLkr")} />
          <CheckField path="fee.isFree" label={t("editor.isFree")} />
        </div>
        <L10nField path="fee.text" label={t("editor.feeText")} multiline />
        <L10nField path="fee.short" label={t("editor.short")} />
      </Section>

      <Section title={t("editor.processingTime")}>
        <div className="grid gap-4 sm:grid-cols-2">
          <CountField path="processingTime.minDays" label={t("editor.minDays")} />
          <CountField path="processingTime.maxDays" label={t("editor.maxDays")} />
        </div>
        <L10nField path="processingTime.text" label={t("editor.timeText")} multiline />
        <L10nField path="processingTime.short" label={t("editor.short")} />
      </Section>

      <Documents />

      <Section title={t("editor.eligibility")}>
        <L10nField path="eligibility" label={t("editor.eligibility")} multiline />
      </Section>

      <Steps />

      <Section title={t("editor.synonyms")}>
        <LinesField path="synonyms" label={t("editor.synonyms")} hint={t("editor.synonymsHint")} />
        <LinesField path="formIds" label={t("editor.formIds")} hint={t("editor.formIdsHint")} />
      </Section>
    </div>
  );
}
