"use client";

import type { QueueStatus } from "@govnav/shared";
import { Users } from "lucide-react";
import { useId, useState } from "react";
import { useI18n } from "@/components/providers/i18n-provider";
import type { Lang } from "@/i18n/dictionaries";
import { ApiError, type OfficeRow } from "@/lib/api";
import { cn } from "@/lib/cn";
import { setQueueStatus } from "@/lib/counter-api";
import { useOfficer } from "@/lib/officer-session";

const LOCALE: Record<Lang, string> = { si: "si-LK", ta: "ta-LK", en: "en-LK" };

function when(iso: string, lang: Lang): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(LOCALE[lang], { dateStyle: "medium", timeStyle: "short" });
}

type Notice = { kind: "saved"; status: QueueStatus } | { kind: "notFound" } | { kind: "failed" } | null;

/**
 * "My office" picker and the Normal / Busy queue toggle. The status is what citizens see on the
 * Offices screen; the server stores only the status and when it was set.
 */
export function QueuePanel({
  offices,
  officesError,
  selectedId,
  onSelect,
  onOfficeUpdated,
}: {
  offices: OfficeRow[] | null;
  officesError: boolean;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onOfficeUpdated: (o: Partial<OfficeRow> & { id: string }) => void;
}) {
  const { t, lang } = useI18n();
  const { request } = useOfficer();
  const selectId = useId();
  const [saving, setSaving] = useState<QueueStatus | null>(null);
  const [notice, setNotice] = useState<Notice>(null);

  const office = offices?.find((o) => o.id === selectedId) ?? null;
  const current: QueueStatus = office?.queueStatus ?? "normal";
  const label = (s: QueueStatus) => (s === "busy" ? t("counter.queueBusy") : t("counter.queueNormal"));

  const set = async (status: QueueStatus) => {
    if (!office || saving || status === current) return;
    setSaving(status);
    setNotice(null);
    try {
      const updated = await setQueueStatus(request, office.id, status);
      onOfficeUpdated({
        id: office.id,
        queueStatus: updated.queueStatus ?? status,
        queueUpdatedAt: updated.queueUpdatedAt ?? null,
      });
      setNotice({ kind: "saved", status: updated.queueStatus ?? status });
    } catch (e) {
      // The offices API answers 404 when it does not know this office id (for example the list is stale).
      setNotice(e instanceof ApiError && e.status === 404 ? { kind: "notFound" } : { kind: "failed" });
    } finally {
      setSaving(null);
    }
  };

  const sorted = offices ? [...offices].sort((a, b) => a.name[lang].localeCompare(b.name[lang], LOCALE[lang])) : [];

  return (
    <section aria-labelledby="counter-queue" className="rounded-2xl bg-surface p-5 ring-1 ring-line print:hidden">
      <label htmlFor={selectId} className="text-sm font-semibold">
        {t("counter.myOffice")}
      </label>
      <select
        id={selectId}
        value={selectedId ?? ""}
        disabled={!offices}
        onChange={(e) => {
          setNotice(null);
          onSelect(e.target.value || null);
        }}
        className="mt-1 min-h-12 w-full rounded-xl bg-surface-2 px-3 ring-1 ring-line focus:ring-2 focus:ring-primary focus:outline-none"
      >
        <option value="">{t("counter.chooseOffice")}</option>
        {sorted.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name[lang]}
          </option>
        ))}
      </select>
      {officesError && (
        <p role="alert" className="mt-2 text-sm font-semibold text-primary">
          {t("counter.officesFailed")}
        </p>
      )}

      <h2 id="counter-queue" className="mt-5 flex items-center gap-2 text-lg font-bold">
        <Users aria-hidden className="size-5 text-primary" />
        {t("counter.queueTitle")}
      </h2>
      {office ? (
        <>
          <div role="group" aria-labelledby="counter-queue" className="mt-2 inline-flex rounded-xl bg-surface-2 p-1 ring-1 ring-line">
            {(["normal", "busy"] as const).map((s) => {
              const on = current === s;
              return (
                <button
                  key={s}
                  type="button"
                  aria-pressed={on}
                  // aria-disabled, not disabled: a disabled button drops keyboard focus while saving.
                  // `set` returns early while a save is in flight.
                  aria-disabled={saving !== null}
                  onClick={() => void set(s)}
                  className={cn(
                    "min-h-11 min-w-28 rounded-lg px-4 font-semibold transition-colors aria-disabled:cursor-wait aria-disabled:opacity-60",
                    on ? (s === "busy" ? "bg-saffron text-ink" : "bg-green text-white") : "text-ink hover:bg-surface",
                  )}
                >
                  {saving === s ? t("counter.queueSaving") : label(s)}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-sm">
            {t("counter.queueNow", { status: label(current) })}
            <span className="block text-xs text-muted">
              {office.queueUpdatedAt ? t("counter.queueUpdated", { time: when(office.queueUpdatedAt, lang) }) : t("counter.queueNever")}
            </span>
          </p>
          <p className="mt-1 text-xs text-muted">{t("counter.queueHint")}</p>
        </>
      ) : (
        <p className="mt-2 text-sm text-muted">{t("counter.queuePickOffice")}</p>
      )}
      <p role="status" aria-live="polite" className="mt-2 min-h-5 text-sm font-semibold">
        {notice?.kind === "saved" && <span className="text-green">{t("counter.queueSaved", { status: label(notice.status) })}</span>}
        {notice?.kind === "notFound" && <span className="text-primary">{t("counter.queueNotFound")}</span>}
        {notice?.kind === "failed" && <span className="text-primary">{t("counter.queueFailed")}</span>}
      </p>
    </section>
  );
}
