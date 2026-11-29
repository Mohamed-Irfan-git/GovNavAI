"use client";

import type { ProcedureDraft } from "@govnav/shared";
import { FilePlus2, LoaderCircle, Upload } from "lucide-react";
import { useId, useState, type Ref } from "react";
import { useI18n } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import type { MessageKey } from "@/i18n/dictionaries";
import { ApiError } from "@/lib/api";
import { pick, SLUG_RE, type EditorApi, type LiveProcedureRow } from "@/lib/editor";

export const NEW_PROCEDURE = "__new__";
const MAX_BYTES = 15 * 1024 * 1024;
const ACCEPT = ".pdf,.png,.jpg,.jpeg,.txt,application/pdf,image/png,image/jpeg,text/plain";

const input =
  "min-h-12 w-full rounded-xl bg-surface-2 px-3 ring-1 ring-line focus:ring-2 focus:ring-primary focus:outline-none";

function errorKey(e: unknown): MessageKey {
  if (!(e instanceof ApiError)) return "editor.errGeneric";
  switch (e.status) {
    case 503:
      return "editor.err503";
    case 415:
      return "editor.err415";
    case 413:
      return "editor.err413";
    case 429:
      return "editor.err429";
    case 422:
      return "editor.err422";
    default:
      return e.kind === "network" ? "editor.loadFailed" : "editor.errGeneric";
  }
}

/** Upload a circular and draft a record from it (Gemini Pro online, rule-based reader offline). */
export function NewDraftForm({
  api,
  procedures,
  procedureChoice,
  onProcedureChoice,
  onCreated,
  ref,
}: {
  api: EditorApi;
  procedures: LiveProcedureRow[];
  procedureChoice: string;
  onProcedureChoice: (id: string) => void;
  onCreated: (draft: ProcedureDraft) => void;
  ref?: Ref<HTMLFormElement>;
}) {
  const { t, lang } = useI18n();
  const uid = useId();
  const [file, setFile] = useState<File | null>(null);
  const [newId, setNewId] = useState("");
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [publisher, setPublisher] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);

  const isNew = procedureChoice === NEW_PROCEDURE;
  const procedureId = isNew ? newId.trim() : procedureChoice;
  const idValid = SLUG_RE.test(procedureId) && procedureId.length >= 2 && procedureId.length <= 64;
  const ready = !!file && idValid && title.trim().length >= 3 && !busy;

  const submit = async () => {
    if (!file || !ready) return;
    if (file.size > MAX_BYTES) {
      setError("editor.err413");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const draft = await api.createDraft({
        file,
        procedureId,
        sourceTitle: title.trim(),
        sourceUrl: url.trim() || undefined,
        publisher: publisher.trim() || undefined,
      });
      onCreated(draft);
    } catch (e) {
      setError(errorKey(e));
      setBusy(false);
    }
  };

  return (
    <form
      ref={ref}
      tabIndex={-1}
      aria-labelledby={`${uid}-title`}
      aria-busy={busy}
      className="rounded-2xl bg-surface p-4 ring-1 ring-line focus:outline-none focus-visible:ring-2 focus-visible:ring-gold"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h2 id={`${uid}-title`} className="flex items-center gap-2 text-lg font-extrabold text-primary-deep">
        <FilePlus2 aria-hidden className="size-5 text-primary" />
        {t("editor.newTitle")}
      </h2>

      <label htmlFor={`${uid}-file`} className="mt-4 block text-sm font-semibold">
        {t("editor.file")}
      </label>
      <input
        id={`${uid}-file`}
        type="file"
        accept={ACCEPT}
        required
        aria-describedby={`${uid}-file-hint`}
        onChange={(e) => {
          setFile(e.target.files?.[0] ?? null);
          setError(null);
        }}
        className="mt-1 block w-full text-sm file:mr-3 file:min-h-11 file:rounded-lg file:border-0 file:bg-primary file:px-4 file:font-semibold file:text-white hover:file:bg-primary-strong"
      />
      <p id={`${uid}-file-hint`} className="mt-1 text-xs text-muted">
        {t("editor.fileHint")}
      </p>

      <label htmlFor={`${uid}-proc`} className="mt-4 block text-sm font-semibold">
        {t("editor.procedure")}
      </label>
      <select
        id={`${uid}-proc`}
        value={procedureChoice}
        onChange={(e) => onProcedureChoice(e.target.value)}
        className={`mt-1 ${input}`}
      >
        <option value="">{t("editor.choose")}</option>
        {procedures.map((p) => (
          <option key={p.id} value={p.id}>
            {pick(p.name, lang, p.id)}
          </option>
        ))}
        <option value={NEW_PROCEDURE}>{t("editor.procedureNew")}</option>
      </select>

      {isNew && (
        <>
          <label htmlFor={`${uid}-id`} className="mt-3 block text-sm font-semibold">
            {t("editor.newId")}
          </label>
          <input
            id={`${uid}-id`}
            value={newId}
            onChange={(e) => setNewId(e.target.value.toLowerCase())}
            aria-describedby={`${uid}-id-hint`}
            aria-invalid={newId.length > 0 && !idValid}
            autoComplete="off"
            spellCheck={false}
            className={`mt-1 font-mono ${input}`}
          />
          <p id={`${uid}-id-hint`} className="mt-1 text-xs text-muted">
            {t("editor.newIdHint")}
          </p>
        </>
      )}

      <label htmlFor={`${uid}-src`} className="mt-4 block text-sm font-semibold">
        {t("editor.sourceTitle")}
      </label>
      <input
        id={`${uid}-src`}
        value={title}
        maxLength={200}
        required
        onChange={(e) => setTitle(e.target.value)}
        placeholder={t("editor.sourceTitleHint")}
        className={`mt-1 ${input}`}
      />

      <label htmlFor={`${uid}-url`} className="mt-3 block text-sm font-semibold">
        {t("editor.sourceUrl")}
      </label>
      <input
        id={`${uid}-url`}
        type="url"
        inputMode="url"
        value={url}
        maxLength={500}
        onChange={(e) => setUrl(e.target.value)}
        placeholder="https://"
        className={`mt-1 ${input}`}
      />

      <label htmlFor={`${uid}-pub`} className="mt-3 block text-sm font-semibold">
        {t("editor.publisher")}
      </label>
      <input
        id={`${uid}-pub`}
        value={publisher}
        maxLength={160}
        onChange={(e) => setPublisher(e.target.value)}
        className={`mt-1 ${input}`}
      />

      <div aria-live="polite">
        {busy && (
          <div role="status" className="mt-4">
            <p className="text-sm font-semibold">{t("editor.creating")}</p>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden>
              <div className="h-full w-1/3 animate-pulse rounded-full bg-primary" />
            </div>
          </div>
        )}
        {error && (
          <p role="alert" className="mt-4 rounded-xl bg-primary/10 p-3 text-sm font-semibold text-primary">
            {t(error)}
          </p>
        )}
      </div>

      <Button type="submit" className="mt-4 w-full" disabled={!ready}>
        {busy ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : <Upload aria-hidden className="size-4" />}
        {t("editor.create")}
      </Button>
    </form>
  );
}
