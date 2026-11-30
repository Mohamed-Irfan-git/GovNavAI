"use client";

import { ArrowLeft, ExternalLink, Globe, Mail, MapPin, Navigation, Phone, Star } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { SourceChip } from "@/components/chat/answer-cards";
import { useI18n } from "@/components/providers/i18n-provider";
import type { Lang } from "@/i18n/dictionaries";
import type { ProcedureSummary } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDays, groupHours, slClock, slTime } from "@/lib/hours";
import { directionsUrl, embedUrl, MAPS_KEY, telHref, type OfficeDetail, type PlacesInfo } from "@/lib/offices";
import { useNow } from "../_components/hooks";
import { BusyPill, DemoLabel, OpenStatus, TypeBadge } from "../_components/office-bits";

const OfficesMap = dynamic(() => import("../_components/offices-map"), {
  ssr: false,
  loading: () => <div className="h-full rounded-2xl bg-surface-2 ring-1 ring-line" aria-hidden />,
});

const action = "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-4 font-bold transition";
const isWebUrl = (u: string) => /^https?:\/\//i.test(u);
const hostOf = (u: string) => {
  try {
    return new URL(u).hostname;
  } catch {
    return u;
  }
};

function PlacesBlock({ places }: { places: PlacesInfo }) {
  const { t } = useI18n();
  const checked = slTime(places.fetchedAt);
  return (
    <section aria-labelledby="google-data" className="rounded-2xl bg-surface-2 p-4 ring-1 ring-line">
      <h2 id="google-data" className="font-extrabold">
        {t("offices.google.title")}
      </h2>
      <p className="mt-1 text-sm text-muted">{t("offices.google.note")}</p>
      <ul className="mt-3 space-y-1.5 text-sm">
        {places.rating !== null && places.userRatingCount !== null && (
          <li className="flex items-center gap-1.5">
            <Star aria-hidden className="size-4 text-gold" />
            {t("offices.google.rating", { rating: places.rating.toFixed(1), count: places.userRatingCount })}
          </li>
        )}
        {places.openNow !== null && (
          <li className="font-semibold">{places.openNow ? t("offices.google.openNow") : t("offices.google.closedNow")}</li>
        )}
      </ul>
      {places.weekdayDescriptions.length > 0 && (
        <details className="mt-2 text-sm">
          <summary className="min-h-12 cursor-pointer py-2 font-semibold">{t("offices.google.hours")}</summary>
          <ul className="space-y-0.5 text-muted">
            {places.weekdayDescriptions.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        </details>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-muted">
        {checked && <span>{t("offices.google.checked", { time: checked })}</span>}
        {places.googleMapsUri && isWebUrl(places.googleMapsUri) && (
          <a
            href={places.googleMapsUri}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-12 items-center gap-1 font-bold text-primary"
          >
            <ExternalLink aria-hidden className="size-3.5" />
            {t("offices.google.view")}
          </a>
        )}
      </div>
    </section>
  );
}

export function OfficeDetailView({
  office,
  procedures,
  placesLang,
}: {
  office: OfficeDetail | null;
  procedures: ProcedureSummary[];
  /** Language the server asked Google for when it fetched the Places block. */
  placesLang: Lang;
}) {
  const { t, lang } = useI18n();
  const now = useNow();
  const router = useRouter();
  const refreshedFor = useRef<Lang | null>(null);
  const hasPlaces = Boolean(office?.places);

  // Google's Places text (opening hours) comes from the server in the language
  // of the first load. When the reader switches language, re-run the server
  // component (the language cookie is already updated) so it matches the page.
  useEffect(() => {
    if (!hasPlaces || lang === placesLang || refreshedFor.current === lang) return;
    refreshedFor.current = lang;
    router.refresh();
  }, [hasPlaces, lang, placesLang, router]);

  if (!office) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-6">
        <Link href="/offices" className="inline-flex min-h-12 items-center gap-1 font-semibold text-primary">
          <ArrowLeft aria-hidden className="size-4" />
          {t("offices.allOffices")}
        </Link>
        <p className="mt-4 text-muted">{t("chat.networkError")}</p>
      </div>
    );
  }

  const names = new Map(procedures.map((p) => [p.id, p.name]));
  const handles = (office.handles ?? []).filter((id) => names.has(id));
  const dayName = (d: number) => t(`hours.d${d}` as never);
  const today = now ? slClock(now).day : null;
  const rows = groupHours(office.hours ?? []);
  const primary = office.sources.find((s) => s.id === office.verification.sourceRef) ?? office.sources[0];

  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <Link href="/offices" className="inline-flex min-h-12 items-center gap-1 font-semibold text-primary">
        <ArrowLeft aria-hidden className="size-4" />
        {t("offices.allOffices")}
      </Link>

      <header className="mt-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <TypeBadge type={office.type} />
          {office.verification.demoData && <DemoLabel />}
        </div>
        <h1 className="mt-2 text-2xl leading-tight font-extrabold">{office.name[lang]}</h1>
        <p className="mt-1 flex items-start gap-1 text-muted">
          <MapPin aria-hidden className="mt-1 size-4 shrink-0" />
          <span>{office.address[lang]}</span>
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <OpenStatus hours={office.hours ?? []} now={now} />
          <BusyPill office={office} />
        </div>
        {office.queueStatus === "busy" && <p className="mt-2 text-sm text-saffron-ink">{t("offices.busyNote")}</p>}
      </header>

      <div className="mt-4 flex flex-wrap gap-2">
        <a href={directionsUrl(office)} target="_blank" rel="noopener noreferrer" className={cn(action, "bg-primary text-white hover:bg-primary-strong")}>
          <Navigation aria-hidden className="size-5" />
          {t("offices.directions")}
        </a>
        {office.phone && (
          <a href={telHref(office.phone)} className={cn(action, "bg-surface ring-1 ring-line hover:ring-primary/40")}>
            <Phone aria-hidden className="size-5" />
            {t("offices.call")}
          </a>
        )}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="h-72 lg:order-2 lg:h-96">
          {MAPS_KEY ? (
            <OfficesMap offices={[office]} selectedId={office.id} lang={lang} label={t("offices.mapLabel")} zoom={16} />
          ) : (
            <iframe
              title={`${t("offices.mapLabel")}: ${office.name[lang]}`}
              src={embedUrl(office.location)}
              loading="lazy"
              referrerPolicy="no-referrer"
              className="h-full w-full rounded-2xl border-0 ring-1 ring-line"
            />
          )}
        </div>

        <div className="space-y-6 lg:order-1">
          <section aria-labelledby="hours-title">
            <h2 id="hours-title" className="font-extrabold">
              {t("offices.hoursTitle")} <span className="text-sm font-semibold text-muted">({t("offices.hoursSlTime")})</span>
            </h2>
            {rows.length > 0 ? (
              <table className="mt-2 w-full text-sm">
                <tbody>
                  {rows.map((r) => {
                    const isToday = today !== null && r.days.includes(today);
                    return (
                      <tr key={`${r.open}-${r.close}-${r.days.join()}`} className={cn("border-b border-line", isToday && "font-bold")}>
                        <th scope="row" className="py-2 pr-3 text-left font-semibold">
                          {formatDays(r.days, dayName)}
                        </th>
                        <td className="py-2 text-right tabular-nums">
                          {r.open}–{r.close}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <p className="mt-1 text-muted">{t("offices.hoursUnknown")}</p>
            )}
            {office.hoursNote && <p className="mt-2 text-sm leading-relaxed text-muted">{office.hoursNote[lang]}</p>}
          </section>

          {(office.phone || office.email || office.website) && (
            <section aria-labelledby="contact-title">
              <h2 id="contact-title" className="font-extrabold">
                {t("offices.contact")}
              </h2>
              <dl className="mt-2 space-y-1 text-sm">
                {office.phone && (
                  <div className="flex items-center gap-2">
                    <dt className="flex items-center gap-1 text-muted">
                      <Phone aria-hidden className="size-4" />
                      {t("offices.phone")}
                    </dt>
                    <dd>
                      <a href={telHref(office.phone)} className="inline-flex min-h-12 items-center font-semibold text-primary">
                        {office.phone}
                      </a>
                    </dd>
                  </div>
                )}
                {office.email && (
                  <div className="flex items-center gap-2">
                    <dt className="flex items-center gap-1 text-muted">
                      <Mail aria-hidden className="size-4" />
                      {t("offices.email")}
                    </dt>
                    <dd className="min-w-0 break-all">
                      <a href={`mailto:${office.email}`} className="inline-flex min-h-12 items-center font-semibold text-primary">
                        {office.email}
                      </a>
                    </dd>
                  </div>
                )}
                {office.website && isWebUrl(office.website) && (
                  <div className="flex items-center gap-2">
                    <dt className="flex items-center gap-1 text-muted">
                      <Globe aria-hidden className="size-4" />
                      {t("offices.website")}
                    </dt>
                    <dd className="min-w-0 break-all">
                      <a
                        href={office.website}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-12 items-center font-semibold text-primary"
                      >
                        {hostOf(office.website)}
                      </a>
                    </dd>
                  </div>
                )}
              </dl>
            </section>
          )}

          {handles.length > 0 && (
            <section aria-labelledby="handles-title">
              <h2 id="handles-title" className="font-extrabold">
                {t("offices.handlesTitle")}
              </h2>
              <ul className="mt-2 space-y-2">
                {handles.map((id) => (
                  <li key={id}>
                    <Link
                      href={`/procedures/${id}`}
                      className="flex min-h-12 items-center justify-between gap-2 rounded-xl bg-surface px-3 font-semibold ring-1 ring-line hover:ring-primary/40"
                    >
                      {names.get(id)?.[lang]}
                      <ArrowLeft aria-hidden className="size-4 rotate-180 text-muted" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {primary && (
            <SourceChip
              source={{
                title: primary.title,
                url: primary.url ?? null,
                verifiedAt: office.verification.verifiedAt ?? null,
                verifiedBy: office.verification.verifiedBy ?? null,
                demoData: office.verification.demoData ?? false,
              }}
            />
          )}
          {office.sources.length > 1 && (
            <details className="text-sm">
              <summary className="min-h-12 cursor-pointer py-2 font-semibold text-muted">
                {t("offices.sources")} ({office.sources.length})
              </summary>
              <ul className="space-y-1">
                {office.sources.map((src) => (
                  <li key={src.id}>
                    {src.url && isWebUrl(src.url) ? (
                      <a href={src.url} target="_blank" rel="noopener noreferrer" className="break-words text-primary underline">
                        {src.title}
                      </a>
                    ) : (
                      src.title
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}

          {office.places && <PlacesBlock places={office.places} />}

          <p className="text-center text-xs text-muted">{t("app.limits")}</p>
        </div>
      </div>
    </div>
  );
}
