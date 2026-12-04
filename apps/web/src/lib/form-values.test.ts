import type { FillPlanField } from "@govnav/shared";
import { describe, expect, it } from "vitest";
import { annualFactor, deriveValues, parseMoney } from "./form-values";

const f = (over: Partial<FillPlanField>): FillPlanField =>
  ({ id: "x", label: { en: "", si: "", ta: "" }, page: 0, bbox: { x: 0, y: 0, w: 0.1, h: 0.1 }, type: "money", status: "input", ...over }) as FillPlanField;

const fields = [
  f({ id: "income-period", type: "choice", options: [
    { value: "monthly", label: { en: "Monthly", si: "", ta: "" }, print: { en: "", si: "මාසික", ta: "" }, annualFactor: 12 },
    { value: "yearly", label: { en: "Yearly", si: "", ta: "" }, print: { en: "", si: "වාර්ෂික", ta: "" }, annualFactor: 1 },
  ] }),
  f({ id: "job" }),
  f({ id: "land" }),
  f({ id: "copy-job", copyOf: "job" }),
  f({ id: "total", sumOf: ["job", "land"] }),
];

describe("form values", () => {
  it("parses money the way citizens type it", () => {
    expect(parseMoney("35,000")).toBe(35000);
    expect(parseMoney("Rs 35000.50")).toBe(35000);
    expect(parseMoney("")).toBeNull();
    expect(parseMoney("abc")).toBeNull();
  });

  it("copies and adds amounts, ignoring what was typed into derived fields", () => {
    const out = deriveValues(fields, { job: "35000", land: "5,000", total: "999", "copy-job": "1" });
    expect(out["copy-job"]).toBe("35,000");
    expect(out.total).toBe("40,000");
    expect(deriveValues(fields, {}).total).toBe("");
  });

  it("reads the yearly factor from the period choice", () => {
    expect(annualFactor(fields, {})).toBe(12);
    expect(annualFactor(fields, { "income-period": "yearly" })).toBe(1);
  });
});
