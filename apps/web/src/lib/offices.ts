import type { GeoPoint, Office, OfficeType } from "@govnav/shared";
import type { Lang } from "@/i18n/dictionaries";
import { agentUrl, ApiError } from "@/lib/api";

/**
 * Offices helpers. Distances are worked out here in the browser: the citizen's position
 * never leaves the device and never appears in a URL.
 */

/** Default reference point for distances: Kuruwita town centre (the demo DS division). */
export const KURUWITA_TOWN: GeoPoint = { lat: 6.776, lng: 80.366 };

/** Display order for the type filter chips. */
export const OFFICE_TYPES: OfficeType[] = ["GN", "DS", "DISTRICT", "RGD", "DRP", "LAND_REGISTRY", "OTHER"];

/** Google's view of the office, added by the API only when a Maps key and placeId exist. */
export interface PlacesInfo {
  googleMapsUri: string | null;
  rating: number | null;
  userRatingCount: number | null;
  openNow: boolean | null;
  weekdayDescriptions: string[];
  fetchedAt: string;
}

export type OfficeDetail = Office & { places?: PlacesInfo };

const EARTH_RADIUS_KM = 6371.0088;

/** Great-circle distance in kilometres. */
export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** "0.8" under 10 km, whole kilometres beyond that. */
export function formatKm(km: number): string {
  return km < 10 ? km.toFixed(1) : String(Math.round(km));
}

/** Offices sorted nearest-first from ``from``, each with its distance. */
export function byDistance<T extends { location: GeoPoint }>(items: T[], from: GeoPoint): { office: T; km: number }[] {
  return items.map((office) => ({ office, km: haversineKm(from, office.location) })).sort((a, b) => a.km - b.km);
}

const coord = (p: GeoPoint) => `${p.lat},${p.lng}`;

/**
 * Google Maps directions to the office. No origin is sent: Google Maps uses the phone's
 * own location if the citizen allows it there.
 */
export function directionsUrl(office: { location: GeoPoint; placeId?: string | null }): string {
  let url = `https://www.google.com/maps/dir/?api=1&destination=${coord(office.location)}`;
  if (office.placeId) url += `&destination_place_id=${encodeURIComponent(office.placeId)}`;
  return url;
}

/** Opens the office on Google Maps (search link, works without an API key). */
export function mapsSearchUrl(office: { location: GeoPoint; placeId?: string | null }): string {
  let url = `https://www.google.com/maps/search/?api=1&query=${coord(office.location)}`;
  if (office.placeId) url += `&query_place_id=${encodeURIComponent(office.placeId)}`;
  return url;
}

/** Keyless Google Maps embed for the detail page. */
export function embedUrl(location: GeoPoint, zoom = 15): string {
  return `https://www.google.com/maps?q=${coord(location)}&z=${zoom}&output=embed`;
}

/** ``tel:`` link: digits and a leading + only. */
export function telHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}

/** Whether the Maps JavaScript API can be used (key inlined at build time). */
export const MAPS_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? "";
/** Advanced markers need a map id; Google's DEMO_MAP_ID works for development. */
export const MAP_ID = process.env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID ?? "DEMO_MAP_ID";

/** One office with the current queue status (and Google data when available). */
export async function fetchOffice(id: string, lang: Lang, init?: RequestInit): Promise<OfficeDetail> {
  let res: Response;
  try {
    res = await fetch(agentUrl(`/v1/offices/${encodeURIComponent(id)}?lang=${lang}`), {
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
      ...init,
    });
  } catch {
    throw new ApiError(0, "network");
  }
  if (res.status === 404 || res.status === 422) throw new ApiError(404, "not_found");
  if (res.status === 429) throw new ApiError(429, "rate_limited");
  if (!res.ok) throw new ApiError(res.status, "server");
  return (await res.json()) as OfficeDetail;
}
