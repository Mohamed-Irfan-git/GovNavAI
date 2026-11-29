import type { OpeningHours } from "@govnav/shared";
import { describe, expect, it } from "vitest";
import { isOpenNow, openState, slTime } from "./hours";

// Weekdays 08:30–16:15 (Sri Lanka time). 2026-11-24 is a Tuesday.
const WEEKDAYS: OpeningHours[] = [{ days: [0, 1, 2, 3, 4], open: "08:30", close: "16:15" }];
const at = (iso: string) => new Date(iso);

describe("openState", () => {
  it("is open during office hours and says when it closes", () => {
    expect(openState(WEEKDAYS, at("2026-11-24T03:00:00Z"))).toEqual({ kind: "open", closes: "16:15" }); // 08:30 Tue
    expect(openState(WEEKDAYS, at("2026-11-24T10:44:00Z"))).toEqual({ kind: "open", closes: "16:15" }); // 16:14
  });

  it("opens later today before opening time", () => {
    expect(openState(WEEKDAYS, at("2026-11-24T02:59:00Z"))).toEqual({
      kind: "closed",
      opens: { day: 1, time: "08:30", inDays: 0 },
    });
  });

  it("opens tomorrow after closing time (closing minute is closed)", () => {
    expect(openState(WEEKDAYS, at("2026-11-24T10:45:00Z"))).toEqual({
      kind: "closed",
      opens: { day: 2, time: "08:30", inDays: 1 },
    });
  });

  it("skips the weekend to Monday", () => {
    // Friday 16:30 and Saturday 10:00 in Colombo.
    expect(openState(WEEKDAYS, at("2026-11-27T11:00:00Z"))).toEqual({
      kind: "closed",
      opens: { day: 0, time: "08:30", inDays: 3 },
    });
    expect(openState(WEEKDAYS, at("2026-11-28T04:30:00Z"))).toEqual({
      kind: "closed",
      opens: { day: 0, time: "08:30", inDays: 2 },
    });
  });

  it("uses the Sri Lanka day, not the UTC day", () => {
    // Sunday 19:00 UTC is already Monday 00:30 in Colombo: opens later today.
    expect(openState(WEEKDAYS, at("2026-11-29T19:00:00Z"))).toEqual({
      kind: "closed",
      opens: { day: 0, time: "08:30", inDays: 0 },
    });
    // Friday 19:00 UTC is Saturday 00:30 in Colombo: two days to Monday, not three.
    expect(openState(WEEKDAYS, at("2026-11-27T19:00:00Z"))).toEqual({
      kind: "closed",
      opens: { day: 0, time: "08:30", inDays: 2 },
    });
    // 18:29 UTC Monday is 23:59 Monday in Colombo; 18:30 is Tuesday 00:00.
    expect(isOpenNow(WEEKDAYS, at("2026-11-30T18:29:00Z"))).toBe(false);
    expect(openState(WEEKDAYS, at("2026-11-30T18:30:00Z"))).toMatchObject({ opens: { day: 1, inDays: 0 } });
  });

  it("handles split sessions and Saturday half-days", () => {
    const split: OpeningHours[] = [
      { days: [0, 1, 2, 3, 4], open: "08:30", close: "12:30" },
      { days: [0, 1, 2, 3, 4], open: "13:30", close: "16:15" },
      { days: [5], open: "09:00", close: "12:00" },
    ];
    expect(openState(split, at("2026-11-24T05:00:00Z"))).toEqual({ kind: "open", closes: "12:30" }); // 10:30
    expect(openState(split, at("2026-11-24T07:30:00Z"))).toEqual({
      kind: "closed",
      opens: { day: 1, time: "13:30", inDays: 0 },
    }); // 13:00 lunch
    expect(openState(split, at("2026-11-27T11:00:00Z"))).toEqual({
      kind: "closed",
      opens: { day: 5, time: "09:00", inDays: 1 },
    }); // Fri 16:30 -> Sat
    expect(openState(split, at("2026-11-28T06:00:00Z"))).toEqual({ kind: "open", closes: "12:00" }); // Sat 11:30
  });

  it("is unknown (never 'closed') without published hours", () => {
    expect(openState([], at("2026-11-24T05:00:00Z"))).toEqual({ kind: "unknown" });
  });

  it("finds next week's same day when that is the only opening", () => {
    const tuesdays: OpeningHours[] = [{ days: [1], open: "09:00", close: "10:00" }];
    expect(openState(tuesdays, at("2026-11-24T05:00:00Z"))).toEqual({
      kind: "closed",
      opens: { day: 1, time: "09:00", inDays: 7 },
    });
  });
});

describe("slTime", () => {
  it("formats an instant as Sri Lanka HH:MM", () => {
    expect(slTime("2026-11-25T09:00:00Z")).toBe("14:30");
    expect(slTime("2026-11-25T18:45:00+00:00")).toBe("00:15");
    expect(slTime("not a date")).toBeNull();
  });
});
