"use client";

import type { Office } from "@govnav/shared";
import { ChevronRight, ExternalLink, LocateFixed, MapPin, Navigation, Phone } from "lucide-react";
import Link from "next/link";
import { useI18n } from "@/components/providers/i18n-provider";
import type { Lang } from "@/i18n/dictionaries";
import { cn } from "@/lib/cn";
import { directionsUrl, formatKm, mapsSearchUrl, telHref } from "@/lib/offices";
import { BusyPill, DemoLabel, OpenStatus, TypeBadge } from "./office-bits";

type L10n = Record<Lang, string>;

const action =
  "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-bold transition";

export function OfficeCard({
  office,
  km,
  now,
  procedureNames,
  selected,
  onShowOnMap,
}: {
  office: Office;
  km: number;
  now: Date | null;
  procedureNames: Map<string, L10n>;
  selected: boolean;
  /** Present only when the interactive map is on screen. */
  onShowOnMap?: () => void;
}) {
  const { t, lang } = useI18n();
  const handles = (office.handles ?? []).filter((id) => procedureNames.has(id));
  const titleId = `office-${office.id}-name`;

  return (
    <article
      id={`office-${office.id}`}
      aria-labelledby={titleId}
      className={cn(
        "scroll-mt-4 rounded-2xl bg-surface p-4 ring-1 transition",
        selected ? "ring-2 ring-primary" : "ring-line",
      )}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <TypeBadge type={office.type} />
        {office.verification.demoData && <DemoLabel />}
      </div>
      <h2 id={titleId} className="mt-1.5 text-lg leading-snug font-extrabold">
        <Link href={`/offices/${office.id}`} className="hover:underline">
          {office.name[lang]}
        </Link>
      </h2>
      <p className="mt-0.5 flex items-start gap-1 text-sm text-muted">
        <MapPin aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span>{office.address[lang]}</span>
      </p>

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="text-sm font-bold">{t("offices.km", { km: formatKm(km) })}</span>
        <OpenStatus hours={office.hours ?? []} now={now} />
        <BusyPill office={office} />
      </div>

      {handles.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 text-sm">
          <span className="text-xs font-bold text-muted">{t("offices.handles")}</span>
          {handles.map((id) => (
            <Link
              key={id}
              href={`/procedures/${id}`}
              className="inline-flex min-h-11 items-center rounded-full bg-surface-2 px-3.5 font-semibold ring-1 ring-line hover:ring-primary/40"
            >
              {procedureNames.get(id)?.[lang]}
            </Link>
          ))}
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <a
          href={directionsUrl(office)}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(action, "bg-primary text-white hover:bg-primary-strong")}
        >
          <Navigation aria-hidden className="size-4" />
          {t("offices.directions")}
        </a>
        {office.phone && (
          <a href={telHref(office.phone)} className={cn(action, "bg-surface-2 ring-1 ring-line hover:ring-primary/40")}>
            <Phone aria-hidden className="size-4" />
            {t("offices.call")}
            <span className="sr-only">{office.phone}</span>
          </a>
        )}
        {onShowOnMap ? (
          <button
            type="button"
            onClick={onShowOnMap}
            aria-pressed={selected}
            className={cn(action, "bg-surface-2 ring-1 ring-line hover:ring-primary/40")}
          >
            <LocateFixed aria-hidden className="size-4" />
            {t("offices.showOnMap")}
          </button>
        ) : (
          <a
            href={mapsSearchUrl(office)}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(action, "bg-surface-2 ring-1 ring-line hover:ring-primary/40")}
          >
            <ExternalLink aria-hidden className="size-4" />
            {t("offices.openInMaps")}
          </a>
        )}
        <Link
          href={`/offices/${office.id}`}
          className={cn(action, "ml-auto text-primary hover:bg-primary/8")}
          aria-label={`${t("offices.details")}: ${office.name[lang]}`}
        >
          {t("offices.details")}
          <ChevronRight aria-hidden className="size-4" />
        </Link>
      </div>
    </article>
  );
}
