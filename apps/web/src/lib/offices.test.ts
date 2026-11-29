import { describe, expect, it } from "vitest";
import {
  byDistance,
  directionsUrl,
  embedUrl,
  formatKm,
  haversineKm,
  KURUWITA_TOWN,
  mapsSearchUrl,
  telHref,
} from "./offices";

const DS_KURUWITA = { lat: 6.7803, lng: 80.364 };
const RATNAPURA = { lat: 6.7079, lng: 80.3808 };
const COLOMBO = { lat: 6.9271, lng: 79.8612 };

describe("haversineKm", () => {
  it("is zero for the same point and symmetric", () => {
    expect(haversineKm(KURUWITA_TOWN, KURUWITA_TOWN)).toBe(0);
    expect(haversineKm(KURUWITA_TOWN, RATNAPURA)).toBeCloseTo(haversineKm(RATNAPURA, KURUWITA_TOWN), 9);
  });

  it("matches known distances", () => {
    // Kuruwita town to Ratnapura: about 7.7 km as the crow flies.
    expect(haversineKm(KURUWITA_TOWN, RATNAPURA)).toBeGreaterThan(7.4);
    expect(haversineKm(KURUWITA_TOWN, RATNAPURA)).toBeLessThan(8.0);
    // Kuruwita to Colombo: about 58 km.
    expect(haversineKm(KURUWITA_TOWN, COLOMBO)).toBeGreaterThan(55);
    expect(haversineKm(KURUWITA_TOWN, COLOMBO)).toBeLessThan(61);
    // One degree of latitude is about 111.2 km.
    expect(haversineKm({ lat: 6, lng: 80 }, { lat: 7, lng: 80 })).toBeCloseTo(111.2, 0);
  });

  it("sorts offices nearest first", () => {
    const rows = byDistance(
      [
        { id: "colombo", location: COLOMBO },
        { id: "ratnapura", location: RATNAPURA },
        { id: "ds", location: DS_KURUWITA },
      ],
      KURUWITA_TOWN,
    );
    expect(rows.map((r) => r.office.id)).toEqual(["ds", "ratnapura", "colombo"]);
    expect(rows[0]!.km).toBeLessThan(1);
  });

  it("formats distances for people", () => {
    expect(formatKm(0.46)).toBe("0.5");
    expect(formatKm(7.74)).toBe("7.7");
    expect(formatKm(58.4)).toBe("58");
  });
});

describe("Google Maps links", () => {
  it("builds a directions URL with only the destination", () => {
    expect(directionsUrl({ location: DS_KURUWITA })).toBe(
      "https://www.google.com/maps/dir/?api=1&destination=6.7803,80.364",
    );
    expect(directionsUrl({ location: DS_KURUWITA, placeId: "ChIJ_ab-12" })).toBe(
      "https://www.google.com/maps/dir/?api=1&destination=6.7803,80.364&destination_place_id=ChIJ_ab-12",
    );
    expect(directionsUrl({ location: DS_KURUWITA, placeId: null })).not.toContain("origin");
  });

  it("escapes place ids", () => {
    expect(directionsUrl({ location: DS_KURUWITA, placeId: "a&b=c" })).toContain("destination_place_id=a%26b%3Dc");
  });

  it("builds keyless search and embed URLs", () => {
    expect(mapsSearchUrl({ location: DS_KURUWITA })).toBe(
      "https://www.google.com/maps/search/?api=1&query=6.7803,80.364",
    );
    expect(mapsSearchUrl({ location: DS_KURUWITA, placeId: "P1" })).toContain("&query_place_id=P1");
    expect(embedUrl(DS_KURUWITA)).toBe("https://www.google.com/maps?q=6.7803,80.364&z=15&output=embed");
  });

  it("builds tel: links with digits only", () => {
    expect(telHref("+94 45 2262238")).toBe("tel:+94452262238");
    expect(telHref("045-226 2238")).toBe("tel:0452262238");
  });
});
