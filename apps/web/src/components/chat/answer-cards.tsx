"use client";

import type {
  AnswerCard as AnswerCardT,
  AskResponse,
  ChecklistItem,
  DeclineCard as DeclineCardT,
  OfficeChip,
} from "@govnav/shared";
import {
  ArrowRight,
  BadgeCheck,
  Building2,
  CircleAlert,
  Clock,
  ExternalLink,
  FileCheck2,
  Lightbulb,
  MapPin,
  Navigation,
  Phone,
  ShieldCheck,
  Sparkles,
  Users,
  Volume2,
  VolumeX,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import { useI18n } from "@/components/providers/i18n-provider";
import type { Lang, MessageKey } from "@/i18n/dictionaries";
import { checklistPreview, directionsUrl, extraTip, formatKm, telHref } from "@/lib/answer";
import { cn } from "@/lib/cn";
import { isOpenNow } from "@/lib/hours";
import { formatSlDate } from "@/lib/sl";

export function SourceChip({ source }: { source: AnswerCardT["source"] }) {
  const { t } = useI18n();
  const date = source.verifiedAt ? formatSlDate(source.verifiedAt) : null;
  return (
    <div className="rounded-xl bg-green/8 p-3 text-sm ring-1 ring-green/20">
      <div className="flex items-start gap-2 text-green">
        <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0" />
        <div className="min-w-0">
          <p className="font-semibold">
            {t("chat.source")}: <span className="font-medium break-words">{source.title}</span>
          </p>
          {date && (
            <p className="text-xs text-green">
              {t("chat.verifiedOn", { date })}
              {source.verifiedBy ? ` ${t("chat.verifiedBy", { name: source.verifiedBy })}` : ""}
            </p>
          )}
        </div>
        {source.url && (
          <a
            href={source.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t("chat.openSource")}
            className="ml-auto flex size-12 shrink-0 items-center justify-center rounded-lg hover:bg-green/10"
          >
            <ExternalLink aria-hidden className="size-4" />
          </a>
        )}
      </div>
      {source.demoData && (
        <p className="mt-2 flex items-center gap-1.5 rounded-lg bg-saffron/12 px-2 py-1 text-xs font-semibold text-saffron-ink">
          <CircleAlert aria-hidden className="size-3.5" />
          {t("chat.sampleData")}
        </p>
      )}
    </div>
  );
}

function Fact({
  icon: Icon,
  label,
  value,
  accent,
  wide,
}: {
  icon: typeof Building2;
  label: string;
  value: string;
  accent?: boolean;
  wide?: boolean;
}) {
  return (
    <div className={cn("min-w-0 rounded-xl bg-surface-2 p-3", wide && "col-span-2 sm:col-span-1")}>
      <p className="flex items-center gap-1 text-[0.7rem] font-bold tracking-wide text-muted uppercase">
        <Icon aria-hidden className="size-3.5" />
        {label}
      </p>
      <p className={cn("mt-1 leading-snug font-bold break-words", accent && "text-green")}>{value}</p>
    </div>
  );
}

// lang goes on the record text only; the sr-only prefixes and the badge are in the
// interface language, which can differ from the answer language.
function ChecklistRow({ item, answerLang }: { item: ChecklistItem; answerLang: Lang }) {
  const { t } = useI18n();
  const tip = extraTip(item);
  return (
    <li className="flex gap-2 py-2 first:pt-0 last:pb-0">
      <FileCheck2 aria-hidden className="mt-0.5 size-4 shrink-0 text-green" />
      <div className="min-w-0 flex-1 text-sm">
        <p className="leading-snug font-semibold break-words">
          <span lang={answerLang}>{item.name}</span>
          {item.aiCanPrefill && (
            <span className="ml-1.5 inline-flex items-center gap-0.5 rounded-md bg-gold/25 px-1.5 py-0.5 align-middle text-[0.7rem] font-bold text-primary-deep">
              <Sparkles aria-hidden className="size-3" />
              {t("answer.aiCanPrefill")}
            </span>
          )}
        </p>
        {item.conditional && (
          <p className="mt-0.5 text-xs leading-snug font-semibold text-saffron-ink">
            <span className="sr-only">{t("answer.whenNeeded")}: </span>
            <span lang={answerLang}>{item.conditional}</span>
          </p>
        )}
        {item.note && (
          <p className="mt-0.5 text-xs leading-snug text-muted" lang={answerLang}>
            {item.note}
          </p>
        )}
        {tip && (
          <p className="mt-1 flex gap-1 text-xs leading-snug">
            <Lightbulb aria-hidden className="mt-px size-3.5 shrink-0 text-saffron" />
            <span>
              <span className="sr-only">{t("answer.tip")}: </span>
              <span lang={answerLang}>{tip}</span>
            </span>
          </p>
        )}
      </div>
    </li>
  );
}

/** The record's documents, compact; the full, tickable list lives on the procedure page. */
function ChecklistSummary({ card, answerLang }: { card: AnswerCardT; answerLang: Lang }) {
  const { t } = useI18n();
  const items = card.checklist ?? [];
  const { shown, hidden } = checklistPreview(items);
  const titleId = useId();
  return (
    <section className="mt-3 rounded-xl bg-surface-2 p-3" aria-labelledby={titleId}>
      <h3 id={titleId} className="flex items-baseline justify-between gap-2 text-sm font-extrabold">
        {t("answer.checklistTitle")}
        <span className="text-xs font-semibold text-muted">{t("answer.checklistCount", { count: items.length })}</span>
      </h3>
      <ul className="mt-2 divide-y divide-line">
        {shown.map((item) => (
          <ChecklistRow key={item.id} item={item} answerLang={answerLang} />
        ))}
      </ul>
      {hidden > 0 && <p className="mt-2 text-xs font-semibold text-muted">{t("answer.more", { count: hidden })}</p>}
      <Link
        href={`/procedures/${card.procedureId}`}
        className="mt-3 flex min-h-12 items-center justify-center gap-2 rounded-xl bg-primary px-4 font-semibold text-white hover:bg-primary-strong"
      >
        {t("answer.seeFullChecklist")}
        <ArrowRight aria-hidden className="size-4" />
      </Link>
    </section>
  );
}

function OfficeChipCard({ office, now, answerLang }: { office: OfficeChip; now: Date; answerLang: Lang }) {
  const { t, lang } = useI18n();
  const hours = office.hours ?? [];
  const open = hours.length > 0 ? isOpenNow(hours, now) : null;
  const tel = telHref(office.phone);
  const typeKey = `answer.officeType.${office.type}` as MessageKey;
  return (
    <li className="rounded-xl bg-surface p-3 ring-1 ring-line">
      <p className="leading-snug font-bold break-words" lang={answerLang}>
        {office.name}
      </p>
      <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
        <span>{t(typeKey)}</span>
        {office.distanceKm != null && (
          <span className="flex items-center gap-0.5">
            <MapPin aria-hidden className="size-3" />
            {t("answer.distance", { km: formatKm(office.distanceKm, lang) })}
          </span>
        )}
        {open !== null && (
          <span
            className={cn(
              "rounded-full px-2 py-0.5 font-bold",
              open ? "bg-green/12 text-green" : "bg-surface-2 text-muted ring-1 ring-line",
            )}
          >
            {open ? t("answer.openNow") : t("answer.closedNow")}
          </span>
        )}
        {office.queueStatus === "busy" && (
          <span className="flex items-center gap-1 rounded-full bg-saffron/15 px-2 py-0.5 font-bold text-saffron-ink">
            <Users aria-hidden className="size-3" />
            {t("answer.busy")}
          </span>
        )}
      </p>
      <div className={cn("mt-2 grid gap-2", tel ? "grid-cols-2" : "grid-cols-1")}>
        <a
          href={directionsUrl(office.location)}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t("answer.directionsLabel", { name: office.name })}
          className="flex min-h-12 items-center justify-center gap-1.5 rounded-lg bg-primary/8 px-3 text-sm font-semibold text-primary ring-1 ring-primary/20 hover:bg-primary/12"
        >
          <Navigation aria-hidden className="size-4" />
          {t("answer.directions")}
        </a>
        {tel && (
          <a
            href={tel}
            aria-label={t("answer.callLabel", { name: office.name })}
            className="flex min-h-12 items-center justify-center gap-1.5 rounded-lg bg-surface-2 px-3 text-sm font-semibold ring-1 ring-line hover:ring-primary/40"
          >
            <Phone aria-hidden className="size-4" />
            {t("answer.call")}
          </a>
        )}
      </div>
    </li>
  );
}

function OfficeChips({ card, answerLang }: { card: AnswerCardT; answerLang: Lang }) {
  const { t } = useI18n();
  // Open/closed is worked out once, when the answer arrives (in Sri Lanka time).
  const [now] = useState(() => new Date());
  const offices = card.offices ?? [];
  const titleId = useId();
  return (
    <section className="mt-3" aria-labelledby={titleId}>
      <h3 id={titleId} className="text-sm font-extrabold">
        {t("answer.officesTitle")}
      </h3>
      <ul className="mt-2 space-y-2">
        {offices.map((o) => (
          <OfficeChipCard key={o.id} office={o} now={now} answerLang={answerLang} />
        ))}
      </ul>
      <p className="mt-1.5 text-[0.7rem] leading-snug text-muted">{t("answer.hoursHint")}</p>
    </section>
  );
}

export function TraceExpander({ response }: { response: AskResponse }) {
  const { t } = useI18n();
  const card = response.card;
  const grounded = card.kind === "answer" ? card.grounded : null;
  return (
    <details className="group mt-3 text-sm">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 font-semibold text-muted hover:text-ink">
        <span className="flex flex-wrap items-center gap-1" aria-hidden>
          {response.trace
            .filter((s) => s.agent !== "retriever")
            .map((s, i) => (
              <span key={`${s.agent}-${i}`} className="flex items-center gap-1">
                {i > 0 && <ArrowRight className="size-3" />}
                <span className="rounded-md bg-gold/20 px-1.5 py-0.5 text-[0.7rem] font-bold tracking-wide text-primary-deep">
                  {s.label}
                </span>
              </span>
            ))}
        </span>
        <span className="underline-offset-2 group-open:underline">{t("chat.howMade")}</span>
      </summary>
      <ol className="mt-2 space-y-1.5 rounded-xl bg-surface-2 p-3">
        {response.trace.map((s, i) => (
          <li key={`${s.agent}-${i}`} className="flex gap-2">
            <span className="font-mono text-xs font-bold text-primary">{s.label}</span>
            <span className="min-w-0 flex-1 text-xs break-words text-muted">{s.detail}</span>
            <span className="font-mono text-xs text-muted">{s.ms} ms</span>
          </li>
        ))}
        {grounded !== null && (
          <li className="flex items-center gap-1.5 pt-1 text-xs text-green">
            <BadgeCheck aria-hidden className="size-3.5" />
            {grounded ? t("chat.groundedYes") : t("chat.groundedTemplate")}
          </li>
        )}
        {response.mode === "offline" && <li className="text-xs text-saffron-ink">{t("chat.demoMode")}</li>}
      </ol>
    </details>
  );
}

export interface ReadAloudProps {
  onToggle: () => void;
  speaking: boolean;
  supported: boolean;
}

/**
 * Read-aloud for one answer. It is always shown, so citizens learn where it is: when this
 * device has no voice for the answer's language it is disabled and says why.
 */
export function ReadAloudButton({ onToggle, speaking, supported }: ReadAloudProps) {
  const { t } = useI18n();
  const noteId = useId();
  return (
    <div className="flex flex-wrap items-center gap-x-2">
      <button
        type="button"
        onClick={onToggle}
        disabled={!supported}
        aria-pressed={supported ? speaking : undefined}
        aria-describedby={supported ? undefined : noteId}
        className="inline-flex min-h-12 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-primary hover:bg-primary/5 disabled:cursor-not-allowed disabled:text-muted disabled:hover:bg-transparent"
      >
        {speaking ? <VolumeX aria-hidden className="size-4" /> : <Volume2 aria-hidden className="size-4" />}
        {speaking ? t("chat.stopReading") : t("chat.readAloud")}
      </button>
      {!supported && (
        <p id={noteId} className="text-xs text-muted">
          {t("voice.readUnavailable")}
        </p>
      )}
    </div>
  );
}

export function AnswerCard({
  card,
  response,
  readAloud,
}: {
  card: AnswerCardT;
  response: AskResponse;
  readAloud: ReadAloudProps;
}) {
  const { t, lang } = useI18n();
  const answerLang = response.language as Lang;
  const hasChecklist = (card.checklist?.length ?? 0) > 0;
  const hasOffices = (card.offices?.length ?? 0) > 0;
  const officesFirst = response.intent === "office";
  return (
    <article className="rounded-2xl bg-surface p-4 shadow-sm ring-1 ring-line" aria-label={card.procedureName}>
      <h2 className="text-lg font-extrabold text-primary" lang={answerLang}>
        {card.procedureName}
      </h2>
      <p className="mt-2 leading-relaxed" lang={answerLang}>
        {card.text}
      </p>
      <div className="mt-1">
        <ReadAloudButton {...readAloud} />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3" lang={answerLang}>
        <Fact icon={Building2} label={t("chat.office")} value={card.facts.office} wide />
        <Fact icon={Wallet} label={t("chat.fee")} value={card.facts.fee} accent={card.facts.isFree} />
        <Fact icon={Clock} label={t("chat.time")} value={card.facts.time} />
      </div>
      {/* What they asked about comes first: offices for "where?", documents otherwise. */}
      {officesFirst && hasOffices && <OfficeChips card={card} answerLang={answerLang} />}
      {hasChecklist && <ChecklistSummary card={card} answerLang={answerLang} />}
      {!officesFirst && hasOffices && <OfficeChips card={card} answerLang={answerLang} />}
      <div className="mt-3">
        <SourceChip source={card.source} />
      </div>
      {!hasChecklist && (
        <Link
          href={`/procedures/${card.procedureId}`}
          className="mt-3 flex min-h-12 items-center justify-center gap-2 rounded-xl bg-primary px-4 font-semibold text-white hover:bg-primary-strong"
        >
          {t("chat.seeChecklist")}
          <ArrowRight aria-hidden className="size-4" />
        </Link>
      )}
      <p className="mt-2 text-center text-xs text-muted">
        {t("chat.documents", { count: card.documentCount })}
        {card.hasForm && ` · ${t("chat.formAvailable")}`}
      </p>
      <TraceExpander response={response} />
      {lang !== answerLang && <span className="sr-only">({answerLang})</span>}
    </article>
  );
}

export function DeclineCard({
  card,
  response,
  onSuggest,
  readAloud,
}: {
  card: DeclineCardT;
  response: AskResponse;
  onSuggest: (name: string) => void;
  readAloud?: ReadAloudProps;
}) {
  const { t } = useI18n();
  return (
    <article className="rounded-2xl bg-surface p-4 ring-1 ring-saffron/40" aria-label={t("chat.declineTitle")}>
      <h2 className="flex items-center gap-2 font-extrabold text-saffron-ink">
        <CircleAlert aria-hidden className="size-5" />
        {t("chat.declineTitle")}
      </h2>
      <p className="mt-2 leading-relaxed" lang={response.language}>
        {card.text}
      </p>
      {readAloud && (
        <div className="mt-1">
          <ReadAloudButton {...readAloud} />
        </div>
      )}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <a
          href={`tel:${card.hotline}`}
          className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-primary px-3 font-semibold text-white"
        >
          <Phone aria-hidden className="size-4" />
          {t("chat.call1919")}
        </a>
        <Link
          href="/offices"
          className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-surface-2 px-3 text-center font-semibold ring-1 ring-line"
        >
          <MapPin aria-hidden className="size-4" />
          {t("chat.findOffice")}
        </Link>
      </div>
      {card.suggestions && card.suggestions.length > 0 && (
        <div className="mt-3">
          <p className="text-sm font-semibold text-muted">{t("chat.didYouMean")}</p>
          <div className="mt-1 flex flex-wrap gap-2">
            {card.suggestions.map((s) => (
              <button
                key={s.procedureId}
                type="button"
                onClick={() => onSuggest(s.name)}
                className="min-h-12 rounded-full bg-surface-2 px-3 text-sm font-semibold ring-1 ring-line hover:ring-primary/40"
              >
                {s.name}
              </button>
            ))}
          </div>
        </div>
      )}
      <TraceExpander response={response} />
    </article>
  );
}
