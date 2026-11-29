import { describe, expect, it, vi } from "vitest";
import { recordVisit, setQueueStatus, visitFeedback, type OfficerRequest } from "./counter-api";
import type { QrPayload } from "./visit-pack";

const payload: QrPayload = {
  v: 1,
  p: "income-certificate",
  o: "ds-kuruwita",
  c: ["nic"],
  d: 5,
  f: "imbulpe-ds-income-certificate-request",
  fp: 80,
  n: "R. M. K. Ratnayake",
  l: "ta",
  t: "2026-11-24",
};

function fakeRequest(result: unknown) {
  const fn = vi.fn<(path: string, init?: RequestInit) => Promise<unknown>>(async () => result);
  return { fn, request: fn as unknown as OfficerRequest };
}

describe("visit outcome", () => {
  it("sends only the anonymous fields, never the name or checklist", () => {
    const body = visitFeedback(payload, false, "missing_document", "ds-kuruwita");
    expect(body).toEqual({
      procedureId: "income-certificate",
      success: false,
      reason: "missing_document",
      language: "ta",
      officeId: "ds-kuruwita",
    });
    const text = JSON.stringify(body);
    expect(text).not.toContain("Ratnayake");
    expect(text).not.toContain("nic");
    expect(text).not.toContain("imbulpe");
  });

  it("drops the reason when the visit was done", () => {
    expect(visitFeedback(payload, true, "other", null)).toEqual({
      procedureId: "income-certificate",
      success: true,
      reason: null,
      language: "ta",
      officeId: null,
    });
  });

  it("posts to the officer feedback endpoint", async () => {
    const { fn, request } = fakeRequest({ ok: true });
    await expect(recordVisit(request, visitFeedback(payload, true, null, null))).resolves.toEqual({ ok: true });
    expect(fn).toHaveBeenCalledWith("/v1/officer/feedback/visit", expect.objectContaining({ method: "POST" }));
  });
});

describe("queue status", () => {
  it("PUTs the status to the office's queue endpoint", async () => {
    const { fn, request } = fakeRequest({ id: "ds-kuruwita", queueStatus: "busy" });
    await setQueueStatus(request, "ds-kuruwita", "busy");
    expect(fn).toHaveBeenCalledWith("/v1/officer/offices/ds-kuruwita/queue", {
      method: "PUT",
      body: JSON.stringify({ status: "busy" }),
    });
  });
});
