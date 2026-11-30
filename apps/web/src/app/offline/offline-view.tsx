"use client";

import { ClipboardCheck, House, RotateCcw, Ticket, WifiOff } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useI18n } from "@/components/providers/i18n-provider";
import { LANGS, type Lang } from "@/i18n/config";
import { getPack, listRequests, type VisitPackSnapshot } from "@/lib/store";

/** The heading and message in each language (from the i18n files, see page.tsx). */
export type OfflineMessages = Record<Lang, { title: string; body: string }>;

interface SavedItem {
  procedureId: string;
  name: string;
  pack: VisitPackSnapshot | undefined;
}

/**
 * Shows the message in all three languages (the citizen may have switched language since
 * this page was saved), then what is saved on this phone: checklists and Visit packs.
 */
export function OfflineView({ messages }: { messages: OfflineMessages }) {
  const { t, lang } = useI18n();
  const [saved, setSaved] = useState<SavedItem[] | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const rows = await listRequests();
        const items = await Promise.all(
          rows.map(async (r) => {
            const pack = await getPack(r.procedureId);
            return { procedureId: r.procedureId, name: pack?.procedure.name[lang] ?? r.procedureId, pack };
          }),
        );
        if (alive) setSaved(items);
      } catch {
        if (alive) setSaved([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [lang]);

  const others = LANGS.filter((l) => l !== lang);
  return (
    <div className="mx-auto max-w-xl px-4 py-8">
      <WifiOff aria-hidden className="size-10 text-primary" />
      <h1 className="mt-3 text-2xl font-extrabold" lang={lang}>
        {messages[lang].title}
      </h1>
      <p className="mt-2" lang={lang}>
        {messages[lang].body}
      </p>
      <div className="mt-4 space-y-3 border-l-4 border-line pl-3 text-sm text-muted">
        {others.map((l) => (
          <div key={l} lang={l}>
            <p className="font-bold text-ink">{messages[l].title}</p>
            <p>{messages[l].body}</p>
          </div>
        ))}
      </div>

      <div className="mt-6 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-primary px-4 font-semibold text-white hover:bg-primary-strong"
        >
          <RotateCcw aria-hidden className="size-4" />
          {t("offline.retry")}
        </button>
        <Link
          href="/"
          className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-surface px-4 font-semibold ring-1 ring-line hover:bg-surface-2"
        >
          <House aria-hidden className="size-4" />
          {t("offline.home")}
        </Link>
      </div>

      <section className="mt-8" aria-labelledby="offline-saved">
        <h2 id="offline-saved" className="text-sm font-bold tracking-wide text-muted uppercase">
          {t("offline.saved")}
        </h2>
        {saved && saved.length === 0 && <p className="mt-2 text-sm text-muted">{t("offline.none")}</p>}
        {saved && saved.length > 0 && (
          <ul className="mt-2 space-y-2">
            {saved.map((s) => (
              <li key={s.procedureId} className="rounded-2xl bg-surface p-3 ring-1 ring-line">
                <p className="font-bold">{s.name}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {/* Plain links: a full page load lets the service worker answer from its cache. */}
                  <a
                    href={`/procedures/${s.procedureId}`}
                    className="inline-flex min-h-12 items-center gap-1.5 rounded-xl bg-surface-2 px-3 text-sm font-semibold ring-1 ring-line"
                  >
                    <ClipboardCheck aria-hidden className="size-4" />
                    {t("offline.checklist")}
                  </a>
                  {s.pack && (
                    <a
                      href={`/visit-pack/${s.procedureId}`}
                      className="inline-flex min-h-12 items-center gap-1.5 rounded-xl bg-primary-deep px-3 text-sm font-semibold text-white"
                    >
                      <Ticket aria-hidden className="size-4" />
                      {t("offline.visitPack")}
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
