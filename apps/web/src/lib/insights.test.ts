import type { CitizenRequest } from "@govnav/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  barFractions,
  checklistProgress,
  dismissForSession,
  dismissedThisSession,
  formatDay,
  insightsPath,
  percent,
  roundedShares,
  sendVisitFeedback,
  shouldAskOutcome,
  sparklinePoints,
  stackSegments,
} from "./insights";

const req = (over: Partial<CitizenRequest> = {}): CitizenRequest => ({
  id: "r1",
  procedureId: "income-certificate",
  language: "si",
  createdAt: "2026-11-20T00:00:00Z",
  updatedAt: "2026-11-21T00:00:00Z",
  status: "exploring",
  checklist: {},
  outcome: "unknown",
  ...over,
});

describe("percent", () => {
  it("rounds and refuses to divide by zero", () => {
    expect(percent(1, 3)).toBe(33);
    expect(percent(2, 3)).toBe(67);
    expect(percent(0, 5)).toBe(0);
    expect(percent(3, 0)).toBeNull();
    expect(percent(Number.NaN, 4)).toBeNull();
  });
});

describe("roundedShares", () => {
  it("always sums to 100 for a non-empty total", () => {
    expect(roundedShares([1, 1, 1])).toEqual([34, 33, 33]);
    expect(roundedShares([2, 1, 0])).toEqual([67, 33, 0]);
    const shares = roundedShares([171, 64, 49]);
    expect(shares.reduce((a, b) => a + b, 0)).toBe(100);
  });
  it("is all zeros when nothing was counted", () => {
    expect(roundedShares([0, 0, 0])).toEqual([0, 0, 0]);
    expect(roundedShares([])).toEqual([]);
  });
});

describe("stackSegments", () => {
  it("lays segments end to end in the given order", () => {
    const segs = stackSegments([
      { key: "si", count: 6 },
      { key: "ta", count: 0 },
      { key: "en", count: 2 },
    ]);
    expect(segs.map((s) => s.key)).toEqual(["si", "ta", "en"]);
    expect(segs.map((s) => s.share)).toEqual([0.75, 0, 0.25]);
    expect(segs.map((s) => s.offset)).toEqual([0, 0.75, 0.75]);
    expect(segs.map((s) => s.pct)).toEqual([75, 0, 25]);
  });
  it("handles an empty window", () => {
    expect(stackSegments([{ key: "si", count: 0 }]).map((s) => [s.share, s.pct])).toEqual([[0, 0]]);
  });
});

describe("barFractions", () => {
  it("scales to the largest row with a visible minimum", () => {
    expect(barFractions([{ key: "a", count: 50 }, { key: "b", count: 25 }, { key: "c", count: 0 }])).toEqual([1, 0.5, 0]);
    expect(barFractions([{ key: "a", count: 1000 }, { key: "b", count: 1 }])[1]).toBe(0.02);
    expect(barFractions([{ key: "a", count: 0 }])).toEqual([0]);
  });
});

describe("sparklinePoints", () => {
  const box = { width: 100, height: 50, pad: 5 };
  it("maps values onto the box, bottom = 0", () => {
    expect(sparklinePoints([0, 5, 10], 10, box)).toBe("5,45 50,25 95,5");
  });
  it("keeps zero series on the baseline and centres a single point", () => {
    expect(sparklinePoints([0, 0], 0, box)).toBe("5,45 95,45");
    expect(sparklinePoints([3], 3, box)).toBe("50,5");
    expect(sparklinePoints([], 3, box)).toBe("");
  });
});

describe("formatDay", () => {
  it("formats a Sri Lanka date without shifting it", () => {
    expect(formatDay("2026-11-25", "en-GB")).toBe("25 Nov");
    expect(formatDay("not-a-date", "en-GB")).toBe("not-a-date");
  });
});

describe("visit outcome question", () => {
  it("asks once the citizen reached the checklist, form or visit pack", () => {
    expect(shouldAskOutcome(req())).toBe(false);
    expect(shouldAskOutcome(req({ status: "checklist" }))).toBe(true);
    expect(shouldAskOutcome(req({ status: "form_ready" }))).toBe(true);
    expect(shouldAskOutcome(req({ visitPackCode: "abc" }))).toBe(true);
    expect(shouldAskOutcome(req(), true)).toBe(true);
    expect(shouldAskOutcome(req({ status: "checklist", outcome: undefined }))).toBe(true);
  });
  it("never asks again after an answer", () => {
    expect(shouldAskOutcome(req({ status: "checklist", outcome: "first_visit_success" }))).toBe(false);
    expect(shouldAskOutcome(req({ status: "form_ready", outcome: "needed_return" }), true)).toBe(false);
  });
  it("counts checklist progress against the procedure's documents", () => {
    expect(checklistProgress(req({ checklist: { a: true, b: false } }), 5)).toEqual({ done: 1, total: 5 });
    expect(checklistProgress(req({ checklist: { a: true, b: true } }))).toEqual({ done: 2, total: 2 });
  });
  it("remembers 'Not yet' for this session only", () => {
    sessionStorage.clear();
    expect(dismissedThisSession().has("r1")).toBe(false);
    dismissForSession("r1");
    dismissForSession("r1");
    expect([...dismissedThisSession()]).toEqual(["r1"]);
    sessionStorage.setItem("govnav-visit-ask-dismissed", "{broken");
    expect(dismissedThisSession().size).toBe(0);
  });
});

describe("sendVisitFeedback", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sends only the anonymous fields", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const extra = { id: "r1", sessionId: "s" } as object;
    await sendVisitFeedback({ procedureId: "income-certificate", success: true, reason: "other", language: "ta", ...extra });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/v1\/feedback\/visit$/);
    expect(JSON.parse(String(init.body))).toEqual({
      procedureId: "income-certificate",
      success: true,
      reason: null,
      language: "ta",
    });
  });

  it("maps errors to ApiError kinds", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 429 })));
    await expect(sendVisitFeedback({ procedureId: "x-y", success: false, language: "si" })).rejects.toMatchObject({
      kind: "rate_limited",
    });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    await expect(sendVisitFeedback({ procedureId: "x-y", success: false, language: "si" })).rejects.toMatchObject({
      kind: "network",
    });
  });
});

it("builds the dashboard path", () => {
  expect(insightsPath(90)).toBe("/v1/officer/insights?days=90");
});
