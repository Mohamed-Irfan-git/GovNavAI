import type { ChecklistItem, GeoPoint } from "@govnav/shared";

/** Sri Lanka bounds, the same as the API's GeoPoint validation. */
const SL_BOUNDS = { latMin: 5.5, latMax: 10.0, lngMin: 79.4, lngMax: 82.0 } as const;

/** Google Maps directions to an office (no API key needed; opens the Maps app on phones). */
export function directionsUrl(location: GeoPoint): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${location.lat},${location.lng}`;
}

/** "tel:" link for a Sri Lankan office number such as "+94 45 2262239" or "045-226 2239". */
export function telHref(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const trimmed = phone.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 7) return null;
  return `tel:${trimmed.startsWith("+") ? "+" : ""}${digits}`;
}

/** "1.2" (km) for the chip, or "0.4" below a kilometre; always one decimal, locale digits. */
export function formatKm(km: number, lang: string): string {
  const locale = lang === "en" ? "en-GB" : `${lang}-LK`;
  return new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(km);
}

/**
 * The citizen's position, coarsened to about 1 km (two decimals) before it leaves the
 * device. Returns null outside Sri Lanka, where the API would reject it anyway.
 */
export function coarseNear(lat: number, lng: number): GeoPoint | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const point = { lat: Math.round(lat * 100) / 100, lng: Math.round(lng * 100) / 100 };
  const inside =
    point.lat >= SL_BOUNDS.latMin &&
    point.lat <= SL_BOUNDS.latMax &&
    point.lng >= SL_BOUNDS.lngMin &&
    point.lng <= SL_BOUNDS.lngMax;
  return inside ? point : null;
}

function squash(text: string | null | undefined): string {
  return (text ?? "").split(/\s+/).filter(Boolean).join(" ");
}

/** The tip to show under a document, unless it only repeats the record's own note. */
export function extraTip(item: ChecklistItem): string | null {
  const tip = squash(item.tip);
  if (!tip) return null;
  return squash(item.note) === tip ? null : tip;
}

/**
 * The compact checklist for a chat answer: the first few documents in the record's
 * own order (it lists what everyone needs first), plus how many more are on the
 * full checklist. Never hides just one item behind a "+1 more" link.
 */
export function checklistPreview(items: ChecklistItem[], max = 5): { shown: ChecklistItem[]; hidden: number } {
  if (items.length <= max + 1) return { shown: items, hidden: 0 };
  return { shown: items.slice(0, max), hidden: items.length - max };
}
