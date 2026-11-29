"use client";

import type { FieldCitation } from "@govnav/shared";
import { ChevronLeft, ChevronRight, FileText, Quote } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { PdfPage } from "@/components/form/pdf-page";
import { useI18n } from "@/components/providers/i18n-provider";
import { cn } from "@/lib/cn";
import { highlight, isTranscriptCitation, sortCitations, sourceType, textPages, type EditorApi } from "@/lib/editor";
import { scrollBehavior } from "@/lib/motion";

type Loaded =
  | { kind: "pdf"; data: ArrayBuffer }
  | { kind: "image"; url: string }
  | { kind: "text"; pages: string[] };

/**
 * Left pane of the draft editor: the uploaded circular (PDF, image or text), page
 * navigation, and every surviving citation. Selecting a citation jumps to its page and
 * shows the exact quote (highlighted in place for text sources).
 */
export function SourcePane({
  api,
  draftId,
  title,
  citations,
  selected,
  onSelect,
  page,
  onPage,
}: {
  api: EditorApi;
  draftId: string;
  title: string;
  citations: FieldCitation[];
  selected: FieldCitation | null;
  onSelect: (c: FieldCitation) => void;
  /** 0-based page index. */
  page: number;
  onPage: (page: number) => void;
}) {
  const { t } = useI18n();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [pdfPages, setPdfPages] = useState(1);

  useEffect(() => {
    let alive = true;
    let objectUrl: string | null = null;
    (async () => {
      try {
        const res = await api.source(draftId);
        const kind = sourceType(res.headers.get("content-type"));
        let next: Loaded;
        if (kind === "pdf") next = { kind: "pdf", data: await res.arrayBuffer() };
        else if (kind === "image") {
          objectUrl = URL.createObjectURL(await res.blob());
          next = { kind: "image", url: objectUrl };
        } else next = { kind: "text", pages: textPages(await res.text()) };
        if (alive) setLoaded(next);
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [api, draftId]);

  const onPageCount = useCallback((n: number) => setPdfPages(n), []);
  const total = loaded?.kind === "text" ? loaded.pages.length : loaded?.kind === "pdf" ? pdfPages : 1;
  const current = Math.min(page, Math.max(total - 1, 0));
  const quoteHere = selected && (selected.page ?? 1) - 1 === current ? selected.quote : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex min-w-0 items-center gap-2 text-base font-extrabold">
          <FileText aria-hidden className="size-5 shrink-0 text-primary" />
          <span className="truncate">
            {t("editor.source")}: {title}
          </span>
        </h2>
        {total > 1 && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              className="inline-flex size-11 items-center justify-center rounded-lg ring-1 ring-line hover:bg-surface-2 disabled:opacity-40"
              onClick={() => onPage(current - 1)}
              disabled={current === 0}
              aria-label={t("editor.prevPage")}
            >
              <ChevronLeft aria-hidden className="size-5" />
            </button>
            <span className="min-w-24 text-center text-sm font-semibold" aria-live="polite">
              {t("editor.page", { n: current + 1, total })}
            </span>
            <button
              type="button"
              className="inline-flex size-11 items-center justify-center rounded-lg ring-1 ring-line hover:bg-surface-2 disabled:opacity-40"
              onClick={() => onPage(current + 1)}
              disabled={current >= total - 1}
              aria-label={t("editor.nextPage")}
            >
              <ChevronRight aria-hidden className="size-5" />
            </button>
          </div>
        )}
      </div>

      <div aria-live="polite">
        {selected && (
          <figure className="rounded-xl bg-gold/15 p-3 ring-1 ring-gold/50">
            <figcaption className="text-xs font-bold text-ink">
              {selected.page ? t("editor.selectedQuote", { n: selected.page }) : t("editor.quoteNoPage")} ·{" "}
              <code className="font-mono">{selected.field}</code>
            </figcaption>
            <blockquote className="mt-1 text-sm leading-relaxed">“{selected.quote}”</blockquote>
            {isTranscriptCitation(selected) && (
              <p className="mt-2 text-xs font-semibold text-saffron-ink">{t("editor.scanQuoteNote")}</p>
            )}
          </figure>
        )}
      </div>

      <div className="max-h-[70vh] overflow-auto rounded-xl bg-surface-2 p-2 ring-1 ring-line">
        {failed && (
          <p role="alert" className="p-4 text-sm font-semibold text-primary">
            {t("editor.sourceFailed")}
          </p>
        )}
        {!loaded && !failed && (
          <p role="status" className="p-4 text-sm text-muted">
            {t("editor.sourceLoading")}
          </p>
        )}
        {loaded?.kind === "pdf" && <PdfPage source={loaded} page={current} onPageCount={onPageCount} />}
        {loaded?.kind === "image" && <PdfPage source={loaded} page={0} />}
        {loaded?.kind === "text" && <TextPage text={loaded.pages[current] ?? ""} quote={quoteHere} />}
      </div>

      <section aria-labelledby="citations-heading">
        <h3 id="citations-heading" className="mb-2 text-sm font-extrabold">
          {t("editor.citations")} ({citations.length})
        </h3>
        {citations.length === 0 ? (
          <p className="rounded-lg bg-saffron/15 p-3 text-sm text-saffron-ink">{t("editor.noCitations")}</p>
        ) : (
          <ul className="grid max-h-[40vh] gap-1.5 overflow-auto pr-1">
            {sortCitations(citations).map((c, i) => {
              const active = selected === c || (selected?.field === c.field && selected.quote === c.quote);
              return (
                <li key={`${c.field}-${i}`}>
                  <button
                    type="button"
                    onClick={() => onSelect(c)}
                    aria-pressed={active}
                    className={cn(
                      "flex min-h-11 w-full flex-col items-start gap-0.5 rounded-lg px-3 py-2 text-left text-sm ring-1 focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none",
                      active ? "bg-gold/20 ring-gold" : "bg-surface ring-line hover:bg-surface-2",
                    )}
                  >
                    <span className="flex items-center gap-1.5 text-xs font-bold text-muted">
                      <Quote aria-hidden className="size-3" />
                      {c.page ? `p.${c.page}` : "–"} · <code className="font-mono">{c.field}</code>
                      {isTranscriptCitation(c) && <span className="text-saffron-ink">· {t("editor.scanQuote")}</span>}
                    </span>
                    <span className="line-clamp-2">{c.quote}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

function TextPage({ text, quote }: { text: string; quote: string | null }) {
  const parts = quote ? highlight(text, quote) : null;
  const markRef = useRef<HTMLElement>(null);
  const found = parts !== null;
  useEffect(() => {
    if (found) markRef.current?.scrollIntoView({ block: "center", behavior: scrollBehavior() });
  }, [found, quote]);
  return (
    <pre className="bg-white p-4 font-sans text-sm leading-relaxed whitespace-pre-wrap text-ink shadow-md ring-1 ring-line">
      {parts ? (
        <>
          {parts[0]}
          <mark ref={markRef} className="rounded bg-gold/60 px-0.5 text-ink">{parts[1]}</mark>
          {parts[2]}
        </>
      ) : (
        text
      )}
    </pre>
  );
}
