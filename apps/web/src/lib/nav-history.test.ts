import { beforeEach, describe, expect, it } from "vitest";
import { pageKind, previousPage, recordVisit, safeNext } from "./nav-history";

describe("nav history", () => {
  beforeEach(() => sessionStorage.clear());

  it("knows where the citizen came from, before and after the current page is recorded", () => {
    recordVisit("/ask");
    expect(previousPage("/procedures/income-certificate")).toBe("/ask"); // not recorded yet
    recordVisit("/procedures/income-certificate");
    expect(previousPage("/procedures/income-certificate")).toBe("/ask");
    recordVisit("/forms/income-certificate?form=imbulpe-ds-income-certificate-request");
    expect(previousPage("/forms/income-certificate")).toBe("/procedures/income-certificate");
  });

  it("treats returning to the previous page as a step back", () => {
    for (const p of ["/ask", "/procedures/x", "/forms/x"]) recordVisit(p);
    recordVisit("/procedures/x"); // the citizen pressed Back
    expect(previousPage("/procedures/x")).toBe("/ask");
    recordVisit("/ask");
    expect(previousPage("/ask")).toBeNull();
  });

  it("labels pages and only accepts this app's paths as ?next=", () => {
    expect(pageKind("/ask")).toBe("chat");
    expect(pageKind("/letters/x")).toBe("letter");
    expect(pageKind("/visit-pack/x")).toBe("pack");
    expect(pageKind("/officer")).toBeNull();
    expect(safeNext("/forms/x")).toBe("/forms/x");
    expect(safeNext("//evil.example")).toBeNull();
    expect(safeNext("https://evil.example")).toBeNull();
    expect(safeNext("/officer")).toBeNull();
    expect(safeNext(["/forms/x"])).toBeNull();
  });
});
