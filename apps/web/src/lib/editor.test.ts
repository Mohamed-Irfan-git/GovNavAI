import type { FieldCitation } from "@govnav/shared";
import { describe, expect, it } from "vitest";
import {
  citationLabel,
  citationsFor,
  cleanRecord,
  covers,
  formatPath,
  formatSlDateTime,
  getPath,
  highlight,
  isChanged,
  isTranscriptCitation,
  livePathFor,
  issuePath,
  missingLangs,
  moveItem,
  newDocumentId,
  parentPath,
  parseIssues,
  parsePath,
  pick,
  remapCitations,
  setPath,
  slugify,
  sourceType,
  textPages,
  toCount,
} from "./editor";

const cite = (field: string, page = 1, quote = "A fee of Rs. 250"): FieldCitation => ({
  field,
  sourceId: "circular-07",
  page,
  quote,
});

describe("record paths", () => {
  it("parses and formats dotted and indexed paths", () => {
    expect(parsePath("requiredDocuments[2].name.si")).toEqual(["requiredDocuments", 2, "name", "si"]);
    expect(parsePath("steps.1.en")).toEqual(["steps", 1, "en"]);
    expect(formatPath(["requiredDocuments", 2, "name", "si"])).toBe("requiredDocuments[2].name.si");
  });

  it("gets values and tolerates missing branches", () => {
    const rec = { fee: { amountLkr: 250 }, requiredDocuments: [{ name: { en: "NIC" } }] };
    expect(getPath(rec, "fee.amountLkr")).toBe(250);
    expect(getPath(rec, "requiredDocuments[0].name.en")).toBe("NIC");
    expect(getPath(rec, "requiredDocuments[3].name.en")).toBeUndefined();
    expect(getPath(rec, "fee.amountLkr.x")).toBeUndefined();
    expect(getPath(null, "fee")).toBeUndefined();
  });

  it("sets immutably and creates containers", () => {
    const rec = { fee: { amountLkr: 250, isFree: false }, steps: [{ en: "a" }] };
    const next = setPath(rec, "fee.amountLkr", 300);
    expect(next.fee.amountLkr).toBe(300);
    expect(rec.fee.amountLkr).toBe(250);
    expect(next.steps).toBe(rec.steps);
    const created = setPath({} as Record<string, unknown>, "requiredDocuments[0].name.si", "ජාතික හැඳුනුම්පත");
    expect(created).toEqual({ requiredDocuments: [{ name: { si: "ජාතික හැඳුනුම්පත" } }] });
    const removed = setPath(rec, "fee.amountLkr", undefined);
    expect("amountLkr" in removed.fee).toBe(false);
  });

  it("walks up to the parent path", () => {
    expect(parentPath("requiredDocuments[0].name.si")).toBe("requiredDocuments[0].name");
    expect(parentPath("requiredDocuments[0]")).toBe("requiredDocuments");
    expect(parentPath("fee")).toBe("");
  });

  it("moves list items", () => {
    expect(moveItem(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
    expect(moveItem(["a", "b"], 0, 5)).toEqual(["a", "b"]);
  });
});

describe("diff against the live record", () => {
  const live = { fee: { amountLkr: 120, isFree: false, text: { en: "Rs 120", si: "රු. 120", ta: "ரூ. 120" } } };

  it("flags changed values only", () => {
    const draft = setPath(live, "fee.amountLkr", 250);
    expect(isChanged(draft, live, "fee.amountLkr")).toBe(true);
    expect(isChanged(draft, live, "fee.text")).toBe(false);
    expect(isChanged(draft, live, "fee")).toBe(true);
  });

  it("treats missing, null, empty and false alike", () => {
    expect(isChanged({ eligibility: { en: "", si: "", ta: "" } }, {}, "eligibility")).toBe(false);
    expect(isChanged({ fee: { isFree: false } }, { fee: {} }, "fee.isFree")).toBe(false);
  });

  it("marks any filled value as changed for a new procedure", () => {
    expect(isChanged({ name: { en: "Land permit" } }, null, "name")).toBe(true);
    expect(isChanged({ name: { en: "" } }, null, "name")).toBe(false);
  });

  it("matches required documents by id, so a reordered list is not all 'changed'", () => {
    const nic = { id: "nic", name: { en: "NIC copy" } };
    const gn = { id: "gn-letter", name: { en: "GN letter" } };
    const live = { requiredDocuments: [nic, gn] };
    const draft = { requiredDocuments: [{ ...gn }, { ...nic, name: { en: "NIC (copy)" } }, { id: "bill", name: { en: "Bill" } }] };
    expect(livePathFor(draft, live, "requiredDocuments[0].name")).toBe("requiredDocuments[1].name");
    expect(isChanged(draft, live, "requiredDocuments[0]")).toBe(false);
    expect(isChanged(draft, live, "requiredDocuments[1].name")).toBe(true);
    expect(livePathFor(draft, live, "requiredDocuments[2]")).toBeNull();
    expect(isChanged(draft, live, "requiredDocuments[2]")).toBe(true);
    expect(isChanged(draft, live, "requiredDocuments")).toBe(true);
  });
});

describe("citations", () => {
  it("matches the server's covers rule", () => {
    expect(covers("fee", "fee.text")).toBe(true);
    expect(covers("fee.text", "fee")).toBe(true);
    expect(covers("requiredDocuments[1]", "requiredDocuments[1].name")).toBe(true);
    expect(covers("requiredDocuments[1]", "requiredDocuments[10]")).toBe(false);
    expect(covers("feet", "fee")).toBe(false);
  });

  it("finds the citations for a field", () => {
    const all = [cite("fee.amountLkr"), cite("processingTime.maxDays", 2), cite("requiredDocuments[0]", 2)];
    expect(citationsFor(all, "fee.amountLkr").map((c) => c.field)).toEqual(["fee.amountLkr"]);
    expect(citationsFor(all, "fee").map((c) => c.field)).toEqual(["fee.amountLkr"]);
    expect(citationsFor(all, "requiredDocuments[0].name")).toHaveLength(1);
    expect(citationsFor(all, "eligibility")).toEqual([]);
  });

  it("keeps citations on the same document when the list changes", () => {
    const all = [cite("requiredDocuments[0]"), cite("requiredDocuments[1].name"), cite("fee.text")];
    // remove document 0: document 1 becomes 0
    const next = remapCitations(all, "requiredDocuments", (i) => (i === 0 ? null : i - 1));
    expect(next.map((c) => c.field)).toEqual(["requiredDocuments[0].name", "fee.text"]);
  });

  it("labels and highlights quotes", () => {
    expect(citationLabel(cite("fee", 2))).toBe("p.2 — “A fee of Rs. 250”");
    expect(citationLabel(cite("fee", 1, "x".repeat(80)), 10)).toMatch(/…”$/);
    expect(highlight("Payable: a FEE of\nRs. 250 at the counter", "A fee of Rs. 250")).toEqual([
      "Payable: ",
      "a FEE of\nRs. 250",
      " at the counter",
    ]);
    expect(highlight("nothing here", "A fee")).toBeNull();
  });
});

describe("helpers", () => {
  it("turns validation locations into record paths", () => {
    expect(issuePath(["requiredDocuments", 0, "name", "si"])).toBe("requiredDocuments[0].name.si");
    expect(issuePath(["body", "record", "fee"])).toBe("fee");
    expect(issuePath([])).toBe("record");
    expect(parseIssues([{ loc: ["category"], msg: "Input should be 'identity'" }, "junk"])).toEqual([
      { loc: ["category"], msg: "Input should be 'identity'" },
    ]);
    expect(parseIssues("nope")).toEqual([]);
  });

  it("finds missing translations and picks a display name", () => {
    expect(missingLangs({ en: "NIC copy", si: " ", ta: "" })).toEqual(["si", "ta"]);
    expect(pick({ en: "Income certificate", si: "ආදායම් සහතිකය" }, "si")).toBe("ආදායම් සහතිකය");
    expect(pick({ en: "Income certificate", ta: "" }, "ta")).toBe("Income certificate");
    expect(pick(null, "en", "income-certificate")).toBe("income-certificate");
  });

  it("makes slugs and document ids", () => {
    expect(slugify("  Land Permit — Transfer! ")).toBe("land-permit-transfer");
    expect(newDocumentId(["document-2"])).toBe("document-3");
    expect(newDocumentId(["nic", "document-3"], "document")).toBe("document-4");
  });

  it("detects the source type and splits text pages", () => {
    expect(sourceType("application/pdf")).toBe("pdf");
    expect(sourceType("image/png")).toBe("image");
    expect(sourceType("text/plain; charset=utf-8")).toBe("text");
    expect(textPages("one\r\ntwo\fthree")).toEqual(["one\ntwo", "three"]);
  });
});

describe("cleanRecord", () => {
  it("drops nulls, blank optional texts and blank list entries", () => {
    const rec = {
      id: "land-permit",
      category: null,
      name: { en: " Land permit ", si: "", ta: "" },
      eligibility: { en: "", si: "", ta: "" },
      fee: { isFree: false, amountLkr: null, text: { en: "Rs 100", si: "", ta: "" }, short: { en: "", si: "", ta: "" } },
      requiredDocuments: [
        { id: "nic", name: { en: "NIC", si: "", ta: "" }, note: { en: "", si: "", ta: "" }, formId: "" },
      ],
      steps: [{ en: "", si: "", ta: "" }, { en: "Go to the DS", si: "", ta: "" }],
      synonyms: ["permit", " ", ""],
    };
    expect(cleanRecord(rec)).toEqual({
      id: "land-permit",
      name: { en: "Land permit", si: "", ta: "" },
      fee: { isFree: false, text: { en: "Rs 100", si: "", ta: "" } },
      requiredDocuments: [{ id: "nic", name: { en: "NIC", si: "", ta: "" } }],
      steps: [{ en: "Go to the DS", si: "", ta: "" }],
      synonyms: ["permit"],
    });
  });

  it("parses day and rupee counts", () => {
    expect(toCount(" 14 ")).toBe(14);
    expect(toCount("")).toBeNull();
    expect(toCount("-3")).toBeNull();
    expect(toCount("2.5")).toBeNull();
  });
});

describe("formatSlDateTime", () => {
  it("shows UTC timestamps as the Sri Lanka calendar date", () => {
    // 20:00 UTC is 01:30 the next morning in Colombo.
    expect(formatSlDateTime("2026-11-28T20:00:00Z")).toBe("2026.11.29");
    expect(formatSlDateTime("2026-11-28T10:00:00+00:00")).toBe("2026.11.28");
  });
  it("keeps plain dates as they are", () => {
    expect(formatSlDateTime("2026-11-28")).toBe("2026.11.28");
  });
});

describe("isTranscriptCitation", () => {
  it("flags quotes checked only against the AI transcript of a scan", () => {
    expect(isTranscriptCitation({ ...cite("fee"), confidence: 0.6 })).toBe(true);
    expect(isTranscriptCitation({ ...cite("fee"), confidence: 1 })).toBe(false);
    expect(isTranscriptCitation(cite("fee"))).toBe(false);
  });
});
