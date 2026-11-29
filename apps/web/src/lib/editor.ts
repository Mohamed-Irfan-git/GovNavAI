/**
 * Procedure editor: pure helpers (record paths, diff against the live record, citation
 * look-up) and the officer API client. The helpers mirror services/agents editor/citations.py,
 * so the browser and the server agree on which citation supports which field.
 */
import type { FieldCitation, ProcedureDraft, Verification } from "@govnav/shared";
import type { Lang } from "@/i18n/dictionaries";

export type L10n = Record<Lang, string>;
export type ProcedureRecord = Record<string, unknown>;
export type PathPart = string | number;

export const LANG_ORDER: readonly Lang[] = ["en", "si", "ta"];

/** Model id the server records for the offline rule-based drafter. */
export const OFFLINE_MODEL = "offline-heuristic";

/** One live procedure row in GET /v1/officer/procedures. */
export interface LiveProcedureRow {
  id: string;
  name: L10n;
  version: number;
  category: string;
  verification: Verification;
}

/** One draft row in GET /v1/officer/procedures. */
export interface DraftSummary {
  id: string;
  procedureId: string;
  baseVersion: number | null;
  name: Partial<L10n> | null;
  status: "draft" | "approved" | "rejected";
  model: string;
  createdAt: string;
  createdBy: string;
  decidedAt: string | null;
  decidedBy: string | null;
  sourceTitle: string;
  citations: number;
  warnings: number;
}

export interface ProcedureListResponse {
  items: LiveProcedureRow[];
  drafts: DraftSummary[];
}

export interface ValidationIssue {
  loc: PathPart[];
  msg: string;
}

// ---------------------------------------------------------------------------
// Paths: "requiredDocuments[2].name.si" <-> ["requiredDocuments", 2, "name", "si"]
// ---------------------------------------------------------------------------

export function parsePath(path: string): PathPart[] {
  const parts: PathPart[] = [];
  for (const m of path.matchAll(/([^.[\]]+)|\[(\d+)\]/g)) {
    if (m[2] !== undefined) parts.push(Number(m[2]));
    else if (m[1] !== undefined) parts.push(/^\d+$/.test(m[1]) ? Number(m[1]) : m[1]);
  }
  return parts;
}

export function formatPath(parts: readonly PathPart[]): string {
  let out = "";
  for (const p of parts) {
    if (typeof p === "number") out += `[${p}]`;
    else out += out ? `.${p}` : p;
  }
  return out;
}

export function getPath(obj: unknown, path: string | readonly PathPart[]): unknown {
  const parts = typeof path === "string" ? parsePath(path) : path;
  let node: unknown = obj;
  for (const p of parts) {
    if (node === null || node === undefined) return undefined;
    if (typeof p === "number") {
      if (!Array.isArray(node)) return undefined;
      node = node[p];
    } else {
      if (typeof node !== "object" || Array.isArray(node)) return undefined;
      node = (node as Record<string, unknown>)[p];
    }
  }
  return node;
}

/**
 * Immutable set: returns a copy of `obj` with `value` at `path`, creating objects/arrays on the way.
 * `undefined` removes the key (or the array slot's value).
 */
export function setPath<T>(obj: T, path: string | readonly PathPart[], value: unknown): T {
  const parts = typeof path === "string" ? parsePath(path) : path;
  const [head, ...rest] = parts;
  if (head === undefined) return value as T;
  const next =
    rest.length === 0 ? value : setPath(getPath(obj, [head]) ?? (typeof rest[0] === "number" ? [] : {}), rest, value);
  if (typeof head === "number") {
    const arr = Array.isArray(obj) ? [...obj] : [];
    arr[head] = next;
    return arr as T;
  }
  const base = obj && typeof obj === "object" && !Array.isArray(obj) ? { ...(obj as Record<string, unknown>) } : {};
  if (next === undefined) delete base[head];
  else base[head] = next;
  return base as T;
}

/** "requiredDocuments[0].name.si" -> "requiredDocuments[0].name"; a top-level key -> "". */
export function parentPath(path: string): string {
  return formatPath(parsePath(path).slice(0, -1));
}

/** Move one list item (used to reorder required documents and steps). */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= list.length || to < 0 || to >= list.length || from === to) return [...list];
  const out = [...list];
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item as T);
  return out;
}

// ---------------------------------------------------------------------------
// Diff against the live record
// ---------------------------------------------------------------------------

function isEmpty(v: unknown): boolean {
  if (v === undefined || v === null || v === "" || v === false) return true;
  if (Array.isArray(v)) return v.every(isEmpty);
  if (typeof v === "object") return Object.values(v as Record<string, unknown>).every(isEmpty);
  return false;
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (isEmpty(a) && isEmpty(b)) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((x, i) => deepEqual(x, b[i]));
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a as object);
    const kb = Object.keys(b as object);
    const all = new Set([...ka, ...kb]);
    for (const k of all) {
      if (!deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) return false;
    }
    return true;
  }
  return false;
}

/**
 * True when the draft's value at `path` differs from the live record. For a new procedure
 * (no live record) any filled-in value counts as changed. Empty strings, nulls and missing
 * keys are treated alike, so an untouched optional field never shows as changed.
 */
export function isChanged(record: unknown, live: unknown, path: string): boolean {
  const draft = getPath(record, path);
  if (live === null || live === undefined) return !isEmpty(draft);
  const livePath = livePathFor(record, live, path);
  if (livePath === null) return !isEmpty(draft);
  return !deepEqual(draft, getPath(live, livePath));
}

const DOC_PATH = /^requiredDocuments\[(\d+)\](.*)$/;

/**
 * Where a draft path sits in the live record. Required documents are matched by their id,
 * not their position, because a revision may reorder the list (the drafter puts the
 * circular's documents first). Returns null for a document the live record does not have.
 */
export function livePathFor(record: unknown, live: unknown, path: string): string | null {
  const m = DOC_PATH.exec(path);
  if (!m) return path;
  const id = getPath(record, ["requiredDocuments", Number(m[1]), "id"]);
  const docs = getPath(live, ["requiredDocuments"]);
  if (typeof id !== "string" || !id || !Array.isArray(docs)) return path;
  const j = docs.findIndex((d) => !!d && typeof d === "object" && (d as { id?: unknown }).id === id);
  return j < 0 ? null : `requiredDocuments[${j}]${m[2] ?? ""}`;
}

// ---------------------------------------------------------------------------
// Citations
// ---------------------------------------------------------------------------

/** Same rule as the server: a citation on "fee" supports "fee.text", and vice versa. */
export function covers(citationField: string, path: string): boolean {
  if (citationField === path) return true;
  for (const [a, b] of [
    [citationField, path],
    [path, citationField],
  ] as const) {
    if (b.startsWith(a) && (b[a.length] === "." || b[a.length] === "[")) return true;
  }
  return false;
}

export function citationsFor(citations: readonly FieldCitation[], path: string): FieldCitation[] {
  return citations.filter((c) => covers(c.field, path));
}

/** Citations sorted by page, then by field, for the source pane list. */
export function sortCitations(citations: readonly FieldCitation[]): FieldCitation[] {
  return [...citations].sort((a, b) => (a.page ?? 0) - (b.page ?? 0) || a.field.localeCompare(b.field));
}

/** After a list item is removed or moved, keep each citation on the same item. */
export function remapCitations(
  citations: readonly FieldCitation[],
  list: string,
  mapping: (index: number) => number | null,
): FieldCitation[] {
  const re = new RegExp(`^${list.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\[(\\d+)\\](.*)$`);
  const out: FieldCitation[] = [];
  for (const c of citations) {
    const m = re.exec(c.field);
    if (!m) {
      out.push(c);
      continue;
    }
    const to = mapping(Number(m[1]));
    if (to !== null) out.push({ ...c, field: `${list}[${to}]${m[2]}` });
  }
  return out;
}

/**
 * True when the quote was only checked against the AI's own transcript of a scan or photo
 * (the server sets confidence below 1). The officer must compare it with the image.
 */
export function isTranscriptCitation(c: FieldCitation): boolean {
  return typeof c.confidence === "number" && c.confidence < 1;
}

const SL_DATE = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Colombo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/**
 * A UTC timestamp (createdAt, decidedAt) as a Sri Lanka date, "2026.11.29".
 * A plain date ("2026-11-29", as in verifiedAt) is already an SL date and is kept as is.
 */
export function formatSlDateTime(iso: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso.replaceAll("-", ".");
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10).replaceAll("-", ".");
  return SL_DATE.format(d).replaceAll("-", ".");
}

/** A citation chip label: "p.2 — “quote…”". */
export function citationLabel(c: FieldCitation, max = 60): string {
  const q = c.quote.length > max ? `${c.quote.slice(0, max - 1).trimEnd()}…` : c.quote;
  return c.page ? `p.${c.page} — “${q}”` : `“${q}”`;
}

/** Split page text around the first case/whitespace-insensitive match of `quote`, for highlighting. */
export function highlight(text: string, quote: string): [string, string, string] | null {
  const words = quote.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  const pattern = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
  const m = new RegExp(pattern, "iu").exec(text);
  if (!m) return null;
  return [text.slice(0, m.index), m[0], text.slice(m.index + m[0].length)];
}

// ---------------------------------------------------------------------------
// Validation errors and record helpers
// ---------------------------------------------------------------------------

/** Turn FastAPI/Pydantic error locations into record paths ("body" and "record" prefixes dropped). */
export function issuePath(loc: readonly PathPart[]): string {
  const parts = [...loc];
  while (parts.length && (parts[0] === "body" || parts[0] === "record")) parts.shift();
  return formatPath(parts) || "record";
}

export function parseIssues(detail: unknown): ValidationIssue[] {
  if (!Array.isArray(detail)) return [];
  return detail
    .filter((e): e is { loc: unknown[]; msg: unknown } => !!e && typeof e === "object" && Array.isArray((e as { loc?: unknown }).loc))
    .map((e) => ({
      loc: e.loc.filter((p): p is PathPart => typeof p === "string" || typeof p === "number"),
      msg: String(e.msg ?? ""),
    }));
}

/** Optional localized fields: dropped when all three languages are blank. */
const OPTIONAL_TEXT = new Set(["short", "note", "conditional", "eligibility"]);

function isLocalized(v: unknown): v is Partial<L10n> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const keys = Object.keys(v);
  return keys.length > 0 && keys.every((k) => (LANG_ORDER as readonly string[]).includes(k));
}

/**
 * Tidy the officer's record before it is saved or approved: trims text, removes nulls,
 * blank optional texts (fee.short, document notes, eligibility…), blank list entries and
 * blank form ids. Required texts stay (even if blank) so validation can point at them.
 */
export function cleanRecord(record: ProcedureRecord): ProcedureRecord {
  const walk = (value: unknown, key: string | null): unknown => {
    if (value === null || value === undefined) return undefined;
    if (typeof value === "string") return value.trim();
    if (Array.isArray(value)) {
      const items = value.map((v) => walk(v, null)).filter((v) => v !== undefined && v !== "");
      return key === "steps" ? items.filter((v) => !isLocalized(v) || missingLangs(v).length < 3) : items;
    }
    if (typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        const next = walk(v, k);
        if (next === undefined) continue;
        if (k === "formId" && next === "") continue;
        if (OPTIONAL_TEXT.has(k) && isLocalized(next) && missingLangs(next).length === 3) continue;
        out[k] = next;
      }
      return out;
    }
    return value;
  };
  return (walk(record, null) ?? {}) as ProcedureRecord;
}

/** "12" -> 12, "" -> null; negative or non-numeric input -> null. */
export function toCount(text: string): number | null {
  const s = text.trim();
  if (!/^\d{1,7}$/.test(s)) return null;
  return Number(s);
}

export function emptyL10n(): L10n {
  return { en: "", si: "", ta: "" };
}

/** Languages with no text yet (for "missing translation" hints). */
export function missingLangs(value: unknown): Lang[] {
  const v = (value ?? {}) as Partial<L10n>;
  return LANG_ORDER.filter((l) => !String(v[l] ?? "").trim());
}

/** The best name to show for a procedure in the UI language. */
export function pick(value: Partial<L10n> | null | undefined, lang: Lang, fallback = ""): string {
  if (!value) return fallback;
  return value[lang]?.trim() || value.en?.trim() || value.si?.trim() || value.ta?.trim() || fallback;
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/g, "");
}

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Unique id for a new required document. */
export function newDocumentId(existing: readonly string[], base = "document"): string {
  const used = new Set(existing);
  let n = existing.length + 1;
  while (used.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

export type SourceType = "pdf" | "image" | "text";

export function sourceType(contentType: string | null): SourceType {
  const ct = (contentType ?? "").toLowerCase();
  if (ct.startsWith("application/pdf")) return "pdf";
  if (ct.startsWith("image/")) return "image";
  return "text";
}

/** Plain-text circulars use a form feed between pages, like the server. */
export function textPages(text: string): string[] {
  return text.replace(/\r\n/g, "\n").split("\f");
}

// ---------------------------------------------------------------------------
// API client (officer routes). `request` / `fetchRaw` come from useOfficer().
// ---------------------------------------------------------------------------

type RequestFn = <T>(path: string, init?: RequestInit) => Promise<T>;
type RawFn = (path: string, init?: RequestInit) => Promise<Response>;

const BASE = "/v1/officer/procedures";

export interface NewDraftInput {
  file: File;
  procedureId: string;
  sourceTitle: string;
  sourceUrl?: string;
  publisher?: string;
}

export function editorApi(request: RequestFn, fetchRaw: RawFn) {
  const draftUrl = (id: string) => `${BASE}/drafts/${encodeURIComponent(id)}`;
  return {
    list: () => request<ProcedureListResponse>(BASE),
    live: (id: string) => request<ProcedureRecord>(`${BASE}/${encodeURIComponent(id)}`),
    createDraft: (input: NewDraftInput) => {
      const body = new FormData();
      body.set("file", input.file);
      body.set("procedureId", input.procedureId);
      body.set("sourceTitle", input.sourceTitle);
      if (input.sourceUrl?.trim()) body.set("sourceUrl", input.sourceUrl.trim());
      if (input.publisher?.trim()) body.set("publisher", input.publisher.trim());
      return request<ProcedureDraft>(`${BASE}/drafts`, { method: "POST", body });
    },
    getDraft: (id: string) => request<ProcedureDraft>(draftUrl(id)),
    saveDraft: (id: string, record: ProcedureRecord, citations: FieldCitation[]) =>
      request<ProcedureDraft>(draftUrl(id), { method: "PUT", body: JSON.stringify({ record, citations }) }),
    reject: (id: string, note: string) =>
      request<ProcedureDraft>(`${draftUrl(id)}/reject`, { method: "POST", body: JSON.stringify({ note: note || null }) }),
    approve: (id: string, record: ProcedureRecord, demoData: boolean, note: string) =>
      request<{ ok: true; procedure: ProcedureRecord }>(`${draftUrl(id)}/approve`, {
        method: "POST",
        body: JSON.stringify({ record, demoData, note: note || null }),
      }),
    source: (id: string) => fetchRaw(`${draftUrl(id)}/source`),
  };
}

export type EditorApi = ReturnType<typeof editorApi>;
