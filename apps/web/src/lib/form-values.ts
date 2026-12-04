import type { FillPlanField } from "@govnav/shared";

/** Whole rupees from what a citizen typed ("35,000", "Rs 35000.00"); same rule as the server. */
export function parseMoney(raw: string | undefined | null): number | null {
  if (!raw) return null;
  const digits = raw.trim().split(".")[0]!.replace(/\D/g, "");
  return digits ? Number(digits) : null;
}

export function formatMoney(amount: number): string {
  return amount.toLocaleString("en-US");
}

/** Values with every copyOf / sumOf field recomputed from the citizen's own amounts. */
export function deriveValues(fields: FillPlanField[], values: Record<string, string>): Record<string, string> {
  const out = { ...values };
  for (const f of fields) {
    if (f.copyOf) {
      const amount = parseMoney(values[f.copyOf]);
      out[f.id] = amount === null ? "" : formatMoney(amount);
    } else if (f.sumOf?.length) {
      const parts = f.sumOf.map((id) => parseMoney(values[id])).filter((n): n is number => n !== null);
      out[f.id] = parts.length ? formatMoney(parts.reduce((a, b) => a + b, 0)) : "";
    }
  }
  return out;
}

/** The selected option of a choice field (the first one when nothing valid is chosen). */
export function selectedOption(field: FillPlanField, value: string | undefined) {
  const options = field.options ?? [];
  return options.find((o) => o.value === value) ?? options[0];
}

/** Money x this factor = per year, from the form's period choice (e.g. 12 for monthly). */
export function annualFactor(fields: FillPlanField[], values: Record<string, string>): number {
  const period = fields.find((f) => f.type === "choice" && f.options?.some((o) => o.annualFactor));
  return (period && selectedOption(period, values[period.id])?.annualFactor) ?? 1;
}
