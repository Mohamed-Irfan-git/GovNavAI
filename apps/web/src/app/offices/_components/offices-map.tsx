"use client";

/**
 * Interactive Google Map (Maps JavaScript API via @vis.gl/react-google-maps).
 * Loaded lazily, and only when NEXT_PUBLIC_GOOGLE_MAPS_API_KEY is set. It shows office
 * markers only: the citizen's own position is never put on the map, so it never
 * influences what is requested from Google.
 */
import type { GeoPoint, Office } from "@govnav/shared";
import { AdvancedMarker, APIProvider, Map as GoogleMap, Pin, useMap } from "@vis.gl/react-google-maps";
import { useEffect } from "react";
import type { Lang } from "@/i18n/dictionaries";
import { KURUWITA_TOWN, MAP_ID, MAPS_KEY } from "@/lib/offices";

export interface OfficesMapProps {
  offices: Pick<Office, "id" | "name" | "location">[];
  selectedId: string | null;
  onSelect?: (id: string) => void;
  lang: Lang;
  label: string;
  zoom?: number;
}

/** Fit every visible office in view whenever the set changes; pan to the selected one. */
function Camera({ points, selected, zoom }: { points: GeoPoint[]; selected: GeoPoint | null; zoom: number }) {
  const map = useMap();
  // Sorted, so re-ordering the same offices (e.g. by a new distance reference point)
  // does not re-fit the map and throw away the user's own pan and zoom.
  const key = points
    .map((p) => `${p.lat},${p.lng}`)
    .sort()
    .join("|");
  useEffect(() => {
    if (!map || points.length === 0) return;
    if (points.length === 1) {
      map.setCenter(points[0]!);
      map.setZoom(zoom);
      return;
    }
    const lats = points.map((p) => p.lat);
    const lngs = points.map((p) => p.lng);
    map.fitBounds(
      { north: Math.max(...lats), south: Math.min(...lats), east: Math.max(...lngs), west: Math.min(...lngs) },
      48,
    );
    // `key` captures the point set; `points` itself is a new array on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, key, zoom]);
  useEffect(() => {
    if (map && selected) map.panTo(selected);
  }, [map, selected]);
  return null;
}

export default function OfficesMap({ offices, selectedId, onSelect, lang, label, zoom = 15 }: OfficesMapProps) {
  const selected = offices.find((o) => o.id === selectedId) ?? null;
  return (
    <div role="region" aria-label={label} className="h-full min-h-72 w-full overflow-hidden rounded-2xl ring-1 ring-line">
      <APIProvider apiKey={MAPS_KEY} language={lang} region="LK">
        <GoogleMap
          mapId={MAP_ID}
          defaultCenter={offices[0]?.location ?? KURUWITA_TOWN}
          defaultZoom={12}
          gestureHandling="cooperative"
          clickableIcons={false}
          streetViewControl={false}
          mapTypeControl={false}
          className="h-full w-full"
        >
          {offices.map((o) => {
            const on = o.id === selectedId;
            return (
              <AdvancedMarker
                key={o.id}
                position={o.location}
                title={o.name[lang]}
                zIndex={on ? 10 : 1}
                onClick={onSelect ? () => onSelect(o.id) : undefined}
              >
                <Pin
                  background={on ? "#B31C1C" : "#5C0F0F"}
                  borderColor={on ? "#F2B705" : "#FFFFFF"}
                  glyphColor="#FFFFFF"
                  scale={on ? 1.35 : 1}
                />
              </AdvancedMarker>
            );
          })}
          <Camera points={offices.map((o) => o.location)} selected={selected?.location ?? null} zoom={zoom} />
        </GoogleMap>
      </APIProvider>
    </div>
  );
}
