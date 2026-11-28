/**
 * Counter view logic: turns a decoded Visit-pack payload plus the verified records into what the
 * officer needs to see at the counter. Pure and synchronous so it is easy to test.
 *
 * Privacy: the payload (which may hold the citizen's name with initials) never leaves the browser.
 * Only the anonymous outcome (procedure, success, reason, language, office) is sent to the server.
 */
import type { FirstVisitReason, FormField, FormMap, LocalizedText, Procedure } from "@govnav/shared";
import type { QrPayload } from "@/lib/visit-pack";

/** Older packs may describe a checklist that has since changed, or a visit long past. */
export const STALE_AFTER_DAYS = 30;

/** localStorage key for the officer's chosen office on this device. */
export const OFFICE_KEY = "govnav-counter-office";

/** The reasons an officer can record when a citizen has to come back (FirstVisitReason). */
export const REASONS: FirstVisitReason[] = ["missing_document", "wrong_office", "wrong_form", "office_closed", "other"];

export interface CounterDoc {
  id: string;
  name: LocalizedText;
  note: LocalizedText | null;
}

export interface ConditionalDoc extends CounterDoc {
  condition: LocalizedText;
  /** Whether the citizen ticked it in their checklist. */
  has: boolean;
}

export interface CounterField {
  id: string;
  number: string | null;
  label: LocalizedText;
  hint: LocalizedText | null;
}

export type CounterWarning =
  | { kind: "stale"; days: number }
  | { kind: "future" }
  | { kind: "badDate" }
  | { kind: "officeMismatch"; packOfficeId: string; selectedOfficeId: string }
  | { kind: "formMismatch"; formId: string }
  | { kind: "checklistChanged"; then: number; now: number };

export interface CounterSummary {
  /** Always-needed documents the citizen ticked. */
  have: CounterDoc[];
  /** Always-needed documents the citizen did not tick: ask for these. */
  missing: CounterDoc[];
  /** Documents needed only in some cases, with their condition. */
  conditional: ConditionalDoc[];
  warnings: CounterWarning[];
  /** Form fields only the office fills (fillMode "officer"). */
  officerFields: CounterField[];
  /** Steps done by hand in front of the officer (fillMode "manual", e.g. the signature). */
  manualFields: CounterField[];
  /** Days since the pack was issued (null when the date is unreadable). */
  ageDays: number | null;
}

export interface SummariseOptions {
  /** The office this officer has selected, if any. */
  selectedOfficeId?: string | null;
  now?: Date;
}

const DAY_MS = 86_400_000;

/** Parses the payload's YYYY-MM-DD issued date as a UTC calendar day (that is how it is written). */
export function parseIssued(t: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  // Reject dates that roll over, such as 2026-02-31.
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return ms;
}

/** Whole days between the issued date and today (UTC calendar days, matching the encoder). */
export function daysSince(t: string, now: Date = new Date()): number | null {
  const issued = parseIssued(t);
  if (issued === null) return null;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((today - issued) / DAY_MS);
}

function field(f: FormField): CounterField {
  return { id: f.id, number: f.number ?? null, label: f.label, hint: f.hint ?? null };
}

export function summarise(
  payload: QrPayload,
  procedure: Pick<Procedure, "id" | "requiredDocuments">,
  form: Pick<FormMap, "id" | "procedureIds" | "fields"> | null,
  opts: SummariseOptions = {},
): CounterSummary {
  // Ticked ids the record does not know (the record changed, or a hand-made code) are ignored.
  const ticked = new Set(payload.c);
  const have: CounterDoc[] = [];
  const missing: CounterDoc[] = [];
  const conditional: ConditionalDoc[] = [];
  for (const d of procedure.requiredDocuments) {
    const doc: CounterDoc = { id: d.id, name: d.name, note: d.note ?? null };
    if (d.conditional) conditional.push({ ...doc, condition: d.conditional, has: ticked.has(d.id) });
    else (ticked.has(d.id) ? have : missing).push(doc);
  }

  const warnings: CounterWarning[] = [];
  const ageDays = daysSince(payload.t, opts.now);
  if (ageDays === null) warnings.push({ kind: "badDate" });
  else if (ageDays < 0) warnings.push({ kind: "future" });
  else if (ageDays > STALE_AFTER_DAYS) warnings.push({ kind: "stale", days: ageDays });

  const selected = opts.selectedOfficeId ?? null;
  if (payload.o && selected && payload.o !== selected) {
    warnings.push({ kind: "officeMismatch", packOfficeId: payload.o, selectedOfficeId: selected });
  }
  if (form && !form.procedureIds.includes(procedure.id)) warnings.push({ kind: "formMismatch", formId: form.id });
  if (payload.d !== procedure.requiredDocuments.length) {
    warnings.push({ kind: "checklistChanged", then: payload.d, now: procedure.requiredDocuments.length });
  }

  const fields = form?.fields ?? [];
  return {
    have,
    missing,
    conditional,
    warnings,
    officerFields: fields.filter((f) => f.fillMode === "officer").map(field),
    manualFields: fields.filter((f) => f.fillMode === "manual").map(field),
    ageDays,
  };
}

/** Suggests a reason when the citizen has to come back: missing documents are the usual cause. */
export function suggestedReason(s: Pick<CounterSummary, "missing" | "warnings">): FirstVisitReason {
  if (s.missing.length > 0) return "missing_document";
  if (s.warnings.some((w) => w.kind === "officeMismatch")) return "wrong_office";
  return "other";
}

/** The chosen office survives reloads on this counter's device. Storage may be blocked: never throw. */
export const officeStore = {
  get(): string | null {
    try {
      const v = localStorage.getItem(OFFICE_KEY);
      return v && /^[a-z0-9-]{2,64}$/.test(v) ? v : null;
    } catch {
      return null;
    }
  },
  set(id: string | null): void {
    try {
      if (id) localStorage.setItem(OFFICE_KEY, id);
      else localStorage.removeItem(OFFICE_KEY);
    } catch {
      /* private mode: remembered for this page only */
    }
  },
};
