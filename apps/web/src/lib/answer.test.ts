import type { ChecklistItem } from "@govnav/shared";
import { describe, expect, it } from "vitest";
import { checklistPreview, coarseNear, directionsUrl, extraTip, formatKm, telHref } from "./answer";

const item = (id: string, extra: Partial<ChecklistItem> = {}): ChecklistItem => ({ id, name: id, ...extra });

describe("directionsUrl", () => {
  it("builds a Google Maps directions link to the office", () => {
    expect(directionsUrl({ lat: 6.7803, lng: 80.364 })).toBe(
      "https://www.google.com/maps/dir/?api=1&destination=6.7803,80.364",
    );
  });
});

describe("telHref", () => {
  it("keeps the + and digits only", () => {
    expect(telHref("+94 45 2262239")).toBe("tel:+94452262239");
    expect(telHref("045-226 2239")).toBe("tel:0452262239");
  });
  it("returns null for missing or junk numbers", () => {
    expect(telHref(null)).toBeNull();
    expect(telHref("")).toBeNull();
    expect(telHref("n/a")).toBeNull();
  });
});

describe("formatKm", () => {
  it("always shows one decimal", () => {
    expect(formatKm(8, "en")).toBe("8.0");
    expect(formatKm(0.44, "en")).toBe("0.4");
    expect(formatKm(12.36, "si")).toMatch(/^12[.,]4$/);
  });
});

describe("coarseNear", () => {
  it("rounds to about a kilometre before anything is sent", () => {
    expect(coarseNear(6.693149, 80.312577)).toEqual({ lat: 6.69, lng: 80.31 });
  });
  it("drops points outside Sri Lanka and bad numbers", () => {
    expect(coarseNear(51.5, -0.12)).toBeNull();
    expect(coarseNear(Number.NaN, 80)).toBeNull();
  });
});

describe("extraTip", () => {
  it("hides a tip that only repeats the record's note", () => {
    expect(extraTip(item("a", { note: "Bring the original.", tip: "Bring the original." }))).toBeNull();
    expect(extraTip(item("a", { note: "Bring the original.", tip: "Ask the GN first." }))).toBe("Ask the GN first.");
    expect(extraTip(item("a", { note: "Bring  the\noriginal. ", tip: "Bring the original." }))).toBeNull();
    expect(extraTip(item("a", { tip: "  " }))).toBeNull();
    expect(extraTip(item("a"))).toBeNull();
  });
});

describe("checklistPreview", () => {
  const items = Array.from({ length: 9 }, (_, i) => item(`d${i}`));
  it("shows the first few in record order and counts the rest", () => {
    const { shown, hidden } = checklistPreview(items, 5);
    expect(shown.map((i) => i.id)).toEqual(["d0", "d1", "d2", "d3", "d4"]);
    expect(hidden).toBe(4);
  });
  it("never hides a single item", () => {
    expect(checklistPreview(items.slice(0, 6), 5)).toEqual({ shown: items.slice(0, 6), hidden: 0 });
  });
});
