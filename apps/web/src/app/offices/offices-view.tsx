"use client";

import type { GeoPoint, OfficeType } from "@govnav/shared";
import { Crosshair, Filter, Lock, Map as MapIcon, X } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/providers/i18n-provider";
import type { Lang } from "@/i18n/dictionaries";
import type { OfficeRow, ProcedureSummary } from "@/lib/api";
import { cn } from "@/lib/cn";
import { byDistance, KURUWITA_TOWN, MAPS_KEY, OFFICE_TYPES } from "@/lib/offices";
import { useIsDesktop, useNow } from "./_components/hooks";
import { OfficeCard } from "./_components/office-card";
import { scrollBehavior } from "@/lib/motion";

// The Maps JavaScript code is only downloaded when a map is actually shown.
const OfficesMap = dynamic(() => import("./_components/offices-map"), {
  ssr: false,
  loading: () => <MapPlaceholder />,
});

function MapPlaceholder() {
  const { t } = useI18n();
  return (
    <div className="flex h-full min-h-72 items-center justify-center rounded-2xl bg-surface-2 text-sm text-muted ring-1 ring-line" role="status">
      {t("offices.mapLoading")}
    </div>
  );
}

type Reference = { kind: "town" } | { kind: "you"; point: GeoPoint };
type LocState = "idle" | "locating" | "denied";

export function OfficesView({
  items,
  procedures,
  procedureId,
}: {
  items: OfficeRow[] | null;
  procedures: ProcedureSummary[];
  procedureId: string | null;
}) {
  const { t, lang } = useI18n();
  const now = useNow();
  const isDesktop = useIsDesktop();
  const [type, setType] = useState<OfficeType | "all">("all");
  const [reference, setReference] = useState<Reference>({ kind: "town" });
  const [loc, setLoc] = useState<LocState>("idle");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mapOpen, setMapOpen] = useState(false);

  const procedureNames = useMemo(
    () => new Map<string, Record<Lang, string>>(procedures.map((p) => [p.id, p.name])),
    [procedures],
  );
  const procedureName = procedureId ? (procedureNames.get(procedureId)?.[lang] ?? procedureId) : null;

  const forProcedure = useMemo(
    () => (items ?? []).filter((o) => !procedureId || (o.handles ?? []).includes(procedureId)),
    [items, procedureId],
  );
  const types = useMemo(() => OFFICE_TYPES.filter((ty) => forProcedure.some((o) => o.type === ty)), [forProcedure]);
  const activeType = type !== "all" && types.includes(type) ? type : "all";

  const from = reference.kind === "you" ? reference.point : KURUWITA_TOWN;
  const rows = useMemo(
    () => byDistance(forProcedure.filter((o) => activeType === "all" || o.type === activeType), from),
    [forProcedure, activeType, from],
  );

  const hasMapKey = MAPS_KEY !== "";
  const showMap = hasMapKey && (isDesktop || mapOpen);

  /** Asks for the position only on tap. It stays in this component's state, nowhere else. */
  const locate = () => {
    if (!("geolocation" in navigator)) {
      setLoc("denied");
      return;
    }
    setLoc("locating");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setReference({ kind: "you", point: { lat: pos.coords.latitude, lng: pos.coords.longitude } });
        setLoc("idle");
      },
      () => {
        setReference({ kind: "town" });
        setLoc("denied");
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 },
    );
  };

  const selectFromMap = useCallback((id: string) => {
    setSelectedId(id);
    document.getElementById(`office-${id}`)?.scrollIntoView({ behavior: scrollBehavior(), block: "nearest" });
  }, []);

  /** List to map. On phones the map sits above the list, so bring it into view first. */
  const mapRef = useRef<HTMLDivElement>(null);
  const showOnMap = useCallback(
    (id: string) => {
      setSelectedId(id);
      if (!isDesktop) mapRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: "nearest" });
    },
    [isDesktop],
  );

  const chip = (on: boolean) =>
    cn(
      "inline-flex min-h-12 shrink-0 items-center rounded-full px-4 text-sm font-bold ring-1 transition",
      on ? "bg-primary text-white ring-primary" : "bg-surface ring-line hover:ring-primary/40",
    );

  return (
    <div className="mx-auto max-w-6xl px-4 py-6">
      <h1 className="text-2xl font-extrabold">{t("offices.title")}</h1>
      <p className="mt-1 text-muted">{t("offices.subtitle")}</p>
      {items?.some((o) => o.verification.demoData) && (
        <p className="mt-2 max-w-3xl text-sm text-muted">{t("offices.unconfirmed")}</p>
      )}

      {procedureId && (
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-2xl bg-gold/15 p-3 ring-1 ring-gold/40">
          <Filter aria-hidden className="size-4 shrink-0 text-primary-deep" />
          <p className="min-w-48 flex-1 font-bold">{t("offices.forProcedure", { name: procedureName ?? "" })}</p>
          <Link href="/offices" scroll={false} className="inline-flex min-h-12 items-center gap-1 rounded-xl bg-surface px-3 text-sm font-bold ring-1 ring-line hover:ring-primary/40">
            <X aria-hidden className="size-4" />
            {t("offices.clearFilter")}
          </Link>
        </div>
      )}

      <div className="mt-4 rounded-2xl bg-surface p-3 ring-1 ring-line">
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-48 flex-1 text-sm">
            {reference.kind === "you" ? t("offices.distanceFromYou") : t("offices.distanceFromTown")}
          </p>
          {reference.kind === "you" ? (
            <button
              type="button"
              onClick={() => setReference({ kind: "town" })}
              className="inline-flex min-h-12 items-center gap-1.5 rounded-xl bg-surface-2 px-3 text-sm font-bold ring-1 ring-line hover:ring-primary/40"
            >
              {t("offices.useKuruwita")}
            </button>
          ) : (
            <button
              type="button"
              onClick={locate}
              disabled={loc === "locating"}
              className="inline-flex min-h-12 items-center gap-1.5 rounded-xl bg-primary px-3 text-sm font-bold text-white hover:bg-primary-strong disabled:opacity-70"
            >
              <Crosshair aria-hidden className="size-4" />
              {loc === "locating" ? t("offices.locating") : t("offices.useLocation")}
            </button>
          )}
        </div>
        <p className="mt-2 flex items-start gap-1.5 text-xs text-muted">
          <Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          {t("offices.locationPrivate")}
        </p>
        {/* Always rendered (never display:none) so screen readers already track this live
            region when the message is inserted; it takes no space while empty. */}
        <p role="status" aria-live="polite" className="text-xs font-semibold text-saffron-ink">
          {loc === "denied" ? t("offices.locationDenied") : ""}
        </p>
      </div>

      {types.length > 1 && (
        <div role="group" aria-label={t("offices.filterLabel")} className="-mx-4 mt-4 flex gap-2 overflow-x-auto px-4 pb-1">
          <button type="button" aria-pressed={activeType === "all"} onClick={() => setType("all")} className={chip(activeType === "all")}>
            {t("offices.all")}
          </button>
          {types.map((ty) => (
            <button key={ty} type="button" aria-pressed={activeType === ty} onClick={() => setType(ty)} className={chip(activeType === ty)}>
              {t(`offices.type.${ty}`)}
            </button>
          ))}
        </div>
      )}

      {hasMapKey && !isDesktop && (
        <button
          type="button"
          onClick={() => setMapOpen((v) => !v)}
          aria-expanded={mapOpen}
          className="mt-3 inline-flex min-h-12 items-center gap-1.5 rounded-xl bg-surface px-3 text-sm font-bold ring-1 ring-line hover:ring-primary/40"
        >
          <MapIcon aria-hidden className="size-4" />
          {mapOpen ? t("offices.mapHide") : t("offices.mapShow")}
        </button>
      )}

      <div className={cn("mt-4", hasMapKey && "lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-6")}>
        {showMap && (
          <div ref={mapRef} className="mb-4 h-72 scroll-mt-4 lg:sticky lg:top-4 lg:order-2 lg:mb-0 lg:h-[calc(100dvh-8rem)]">
            <OfficesMap
              offices={rows.map((r) => r.office)}
              selectedId={selectedId}
              onSelect={selectFromMap}
              lang={lang}
              label={t("offices.mapLabel")}
            />
          </div>
        )}

        <section aria-labelledby="offices-count" className="lg:order-1">
          <p id="offices-count" aria-live="polite" className="mb-2 text-sm font-bold tracking-wide text-muted uppercase">
            {items !== null && t("offices.count", { count: rows.length })}
          </p>
          {items === null && <p className="text-muted">{t("chat.networkError")}</p>}
          {items !== null && rows.length === 0 && <p className="text-muted">{t("offices.none")}</p>}
          <ul className="space-y-3">
            {rows.map(({ office, km }) => (
              <li key={office.id}>
                <OfficeCard
                  office={office}
                  km={km}
                  now={now}
                  procedureNames={procedureNames}
                  selected={office.id === selectedId}
                  onShowOnMap={showMap ? () => showOnMap(office.id) : undefined}
                />
              </li>
            ))}
          </ul>
          <p className="mt-6 text-center text-xs text-muted">{t("app.limits")}</p>
        </section>
      </div>
    </div>
  );
}
