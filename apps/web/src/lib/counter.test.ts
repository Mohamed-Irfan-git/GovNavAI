import type { FormMap, Procedure } from "@govnav/shared";
import { afterEach, describe, expect, it } from "vitest";
import { daysSince, OFFICE_KEY, officeStore, parseIssued, suggestedReason, summarise } from "./counter";
import type { QrPayload } from "./visit-pack";

const L = (en: string) => ({ en, si: `si ${en}`, ta: `ta ${en}` });

const procedure: Pick<Procedure, "id" | "requiredDocuments"> = {
  id: "income-certificate",
  requiredDocuments: [
    { id: "application-form", name: L("Application form") },
    { id: "nic", name: L("NIC"), note: L("Original and a copy") },
    { id: "proof-of-income", name: L("Proof of income") },
    { id: "salary-details", name: L("Salary details"), conditional: L("If you earn from a job") },
    { id: "income-affidavit", name: L("Affidavit"), conditional: L("If income is over Rs 15,000") },
  ],
};

const bbox = { x: 0.1, y: 0.1, w: 0.2, h: 0.05 };
const form: Pick<FormMap, "id" | "procedureIds" | "fields"> = {
  id: "imbulpe-ds-income-certificate-request",
  procedureIds: ["income-certificate"],
  fields: [
    { id: "full-name", number: "01", label: L("Full name"), page: 0, bbox, fillMode: "auto" },
    { id: "purpose", number: "05", label: L("Purpose"), page: 0, bbox, fillMode: "confirm" },
    { id: "applicant-signature", number: "06", label: L("Your signature"), page: 0, bbox, fillMode: "manual", type: "signature" },
    { id: "gn-recommendation", label: L("GN recommendation"), page: 0, bbox, fillMode: "officer", hint: L("GN writes this") },
    { id: "ds-approval", label: L("DS approval"), page: 0, bbox, fillMode: "officer" },
  ],
};

const base: QrPayload = {
  v: 1,
  p: "income-certificate",
  o: "ds-kuruwita",
  c: [],
  d: 5,
  f: form.id,
  fp: 80,
  n: null,
  l: "si",
  t: "2026-11-24",
};
const now = new Date("2026-11-25T06:00:00Z");
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

describe("summarise", () => {
  it("all ticked: nothing to ask for, no warnings", () => {
    const s = summarise({ ...base, c: procedure.requiredDocuments.map((d) => d.id) }, procedure, form, {
      now,
      selectedOfficeId: "ds-kuruwita",
    });
    expect(ids(s.have)).toEqual(["application-form", "nic", "proof-of-income"]);
    expect(s.missing).toEqual([]);
    expect(s.conditional.every((d) => d.has)).toBe(true);
    expect(s.warnings).toEqual([]);
    expect(s.ageDays).toBe(1);
    expect(s.have[1]!.note?.en).toBe("Original and a copy");
  });

  it("none ticked: every always-needed document is asked for", () => {
    const s = summarise(base, procedure, form, { now });
    expect(s.have).toEqual([]);
    expect(ids(s.missing)).toEqual(["application-form", "nic", "proof-of-income"]);
    expect(suggestedReason(s)).toBe("missing_document");
  });

  it("keeps conditional documents apart, with their condition and tick", () => {
    const s = summarise({ ...base, c: ["salary-details"] }, procedure, form, { now });
    expect(s.conditional).toEqual([
      { id: "salary-details", name: L("Salary details"), note: null, condition: L("If you earn from a job"), has: true },
      { id: "income-affidavit", name: L("Affidavit"), note: null, condition: L("If income is over Rs 15,000"), has: false },
    ]);
    expect(ids([...s.have, ...s.missing])).not.toContain("salary-details");
  });

  it("warns when the pack is older than 30 days", () => {
    expect(summarise({ ...base, t: "2026-10-26" }, procedure, form, { now }).warnings).toEqual([]);
    expect(summarise({ ...base, t: "2026-10-25" }, procedure, form, { now }).warnings).toEqual([{ kind: "stale", days: 31 }]);
  });

  it("warns when the pack is dated in the future or the date is unreadable", () => {
    expect(summarise({ ...base, t: "2026-11-26" }, procedure, form, { now }).warnings).toEqual([{ kind: "future" }]);
    expect(summarise({ ...base, t: "" }, procedure, form, { now }).warnings).toEqual([{ kind: "badDate" }]);
    expect(summarise({ ...base, t: "2026-02-31" }, procedure, form, { now }).warnings).toEqual([{ kind: "badDate" }]);
  });

  it("warns on an office mismatch only when both offices are known", () => {
    const s = summarise(base, procedure, form, { now, selectedOfficeId: "gn-kuruwita-155" });
    expect(s.warnings).toEqual([{ kind: "officeMismatch", packOfficeId: "ds-kuruwita", selectedOfficeId: "gn-kuruwita-155" }]);
    expect(suggestedReason({ missing: [], warnings: s.warnings })).toBe("wrong_office");
    expect(summarise(base, procedure, form, { now, selectedOfficeId: null }).warnings).toEqual([]);
    expect(summarise({ ...base, o: null }, procedure, form, { now, selectedOfficeId: "ds-kuruwita" }).warnings).toEqual([]);
  });

  it("treats an office that handles another step of the procedure as a normal step, not a wrong office", () => {
    // Kumari's pack names Kuruwita DS, but her first stop is her GN, which handles income-certificate.
    const all = procedure.requiredDocuments.map((d) => d.id);
    const s = summarise({ ...base, c: all }, procedure, form, {
      now,
      selectedOfficeId: "gn-kuruwita-155",
      selectedOfficeHandles: ["income-certificate", "character-certificate"],
    });
    expect(s.warnings).toEqual([{ kind: "officeOtherStep", packOfficeId: "ds-kuruwita", selectedOfficeId: "gn-kuruwita-155" }]);
    expect(suggestedReason(s)).toBe("other");
    // An office that does not handle the procedure is still a mismatch.
    const wrong = summarise({ ...base, c: all }, procedure, form, {
      now,
      selectedOfficeId: "gn-elsewhere",
      selectedOfficeHandles: ["character-certificate"],
    });
    expect(wrong.warnings).toEqual([{ kind: "officeMismatch", packOfficeId: "ds-kuruwita", selectedOfficeId: "gn-elsewhere" }]);
    expect(suggestedReason(wrong)).toBe("wrong_office");
  });

  it("still flags an office in another DS division, even if it handles the procedure", () => {
    const all = procedure.requiredDocuments.map((d) => d.id);
    const opts = {
      now,
      selectedOfficeId: "gn-elsewhere-12",
      selectedOfficeHandles: ["income-certificate"],
      packOfficeArea: { district: "Ratnapura", dsDivision: "Kuruwita" },
    };
    const other = summarise({ ...base, c: all }, procedure, form, {
      ...opts,
      selectedOfficeArea: { district: "Ratnapura", dsDivision: "Eheliyagoda" },
    });
    expect(other.warnings.map((w) => w.kind)).toEqual(["officeMismatch"]);
    expect(suggestedReason(other)).toBe("wrong_office");
    const same = summarise({ ...base, c: all }, procedure, form, {
      ...opts,
      selectedOfficeArea: { district: "ratnapura", dsDivision: "Kuruwita " },
    });
    expect(same.warnings.map((w) => w.kind)).toEqual(["officeOtherStep"]);
  });

  it("suggests 'wrong_form' when the pack's form belongs to another procedure", () => {
    const all = procedure.requiredDocuments.map((d) => d.id);
    const s = summarise({ ...base, c: all }, procedure, { ...form, procedureIds: ["character-certificate"] }, { now });
    expect(suggestedReason(s)).toBe("wrong_form");
  });

  it("ignores ticked ids the record does not know", () => {
    const s = summarise({ ...base, c: ["nic", "old-removed-doc", "made-up"] }, procedure, form, { now });
    expect(ids(s.have)).toEqual(["nic"]);
    expect(ids(s.missing)).toEqual(["application-form", "proof-of-income"]);
    expect(JSON.stringify(s)).not.toContain("made-up");
  });

  it("flags a checklist that changed since the pack was made", () => {
    const s = summarise({ ...base, d: 4 }, procedure, form, { now });
    expect(s.warnings).toEqual([{ kind: "checklistChanged", then: 4, now: 5 }]);
  });

  it("lists officer-only fields and hand-done steps from the form", () => {
    const s = summarise(base, procedure, form, { now });
    expect(ids(s.officerFields)).toEqual(["gn-recommendation", "ds-approval"]);
    expect(s.officerFields[0]!.hint?.en).toBe("GN writes this");
    expect(s.manualFields).toEqual([{ id: "applicant-signature", number: "06", label: L("Your signature"), hint: null }]);
  });

  it("works without a form, and flags a form that belongs to another procedure", () => {
    const none = summarise({ ...base, f: null }, procedure, null, { now });
    expect(none.officerFields).toEqual([]);
    expect(none.manualFields).toEqual([]);
    const other = summarise(base, procedure, { ...form, procedureIds: ["character-certificate"] }, { now });
    expect(other.warnings).toEqual([{ kind: "formMismatch", formId: form.id }]);
  });

  it("suggests 'other' when nothing obvious explains a return visit", () => {
    const s = summarise({ ...base, c: ["application-form", "nic", "proof-of-income"] }, procedure, form, { now });
    expect(suggestedReason(s)).toBe("other");
  });
});

describe("issued date", () => {
  it("parses YYYY-MM-DD strictly", () => {
    expect(parseIssued("2026-11-24")).toBe(Date.UTC(2026, 10, 24));
    expect(parseIssued("2026.11.24")).toBeNull();
    expect(parseIssued("2026-13-01")).toBeNull();
  });

  it("counts UTC calendar days, like the encoder writes them", () => {
    expect(daysSince("2026-11-25", new Date("2026-11-25T23:59:00Z"))).toBe(0);
    expect(daysSince("2026-11-24", new Date("2026-11-25T00:01:00Z"))).toBe(1);
    expect(daysSince("nope", now)).toBeNull();
  });
});

describe("office choice storage", () => {
  afterEach(() => localStorage.clear());

  it("remembers a valid office id and ignores junk", () => {
    officeStore.set("ds-kuruwita");
    expect(localStorage.getItem(OFFICE_KEY)).toBe("ds-kuruwita");
    expect(officeStore.get()).toBe("ds-kuruwita");
    localStorage.setItem(OFFICE_KEY, "<script>");
    expect(officeStore.get()).toBeNull();
    officeStore.set(null);
    expect(localStorage.getItem(OFFICE_KEY)).toBeNull();
  });
});
