/**
 * P5-T01 — habit primitives: streak math, schedule validation.
 * The streak is honest: only scheduled days count, a scheduled day with
 * no check-off (including today) breaks the streak, and unscheduled days
 * are skipped silently.
 */
import { describe, expect, it } from "vitest";
import {
  computeStreak,
  isScheduledOn,
  parseSchedule,
  shiftDate,
  validateSchedule,
} from "./habits";

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const TODAY = "2026-12-27";

describe("validateSchedule (P5-T01)", () => {
  it("accepts a valid set of weekday indices and dedupes + sorts", () => {
    const result = validateSchedule([3, 1, 3, 5]);
    expect(result.valid).toBe(true);
    expect(result.schedule).toEqual([1, 3, 5]);
    expect(result.messageFa).toBeNull();
  });

  it("rejects empty, non-integer and out-of-range inputs", () => {
    expect(validateSchedule([]).valid).toBe(false);
    expect(validateSchedule("saturday").valid).toBe(false);
    expect(validateSchedule([7]).valid).toBe(false);
    expect(validateSchedule([-1]).valid).toBe(false);
    expect(validateSchedule([1.5]).valid).toBe(false);
  });
});

describe("parseSchedule (P5-T01)", () => {
  it("parses serialized schedules and drops junk", () => {
    expect(parseSchedule("[0,2,4]")).toEqual([0, 2, 4]);
    expect(parseSchedule("[]")).toEqual([]);
    expect(parseSchedule("not-json")).toEqual([]);
    expect(parseSchedule('["a",5]')).toEqual([5]);
  });
});

describe("isScheduledOn (P5-T01)", () => {
  it("matches the weekday index of the date", () => {
    expect(isScheduledOn(EVERY_DAY, TODAY)).toBe(true);
    expect(isScheduledOn([0], "2026-12-27")).toBe(false);
    expect(isScheduledOn([0], "invalid")).toBe(false);
  });
});

describe("computeStreak (P5-T01)", () => {
  it("counts consecutive scheduled completions ending today", () => {
    const streak = computeStreak({
      completedDates: [shiftDate(TODAY, -2), shiftDate(TODAY, -1), TODAY],
      schedule: EVERY_DAY,
      todayIso: TODAY,
    });
    expect(streak).toBe(3);
  });

  it("breaks to zero when today (scheduled) is not done", () => {
    const streak = computeStreak({
      completedDates: [shiftDate(TODAY, -2), shiftDate(TODAY, -1)],
      schedule: EVERY_DAY,
      todayIso: TODAY,
    });
    expect(streak).toBe(0);
  });

  it("skips unscheduled days without breaking the streak", () => {
    // Schedule only Saturday (0) and Sunday (1): the Mon–Fri gap is skipped.
    // 20 Dec is a Sunday, 26 Dec a Saturday, 27 Dec a Sunday (today).
    const streak = computeStreak({
      completedDates: ["2026-12-20", "2026-12-26", "2026-12-27"],
      schedule: [0, 1],
      todayIso: TODAY,
    });
    // Walk: 27 (done), 26 (done), skip Mon–Fri, 20 (done), 19 (Sat, done?
    // no — 19 is not in the list) → 19 breaks it. Streak = 3.
    expect(streak).toBe(3);
  });

  it("breaks at a scheduled day that was not completed", () => {
    const streak = computeStreak({
      completedDates: ["2026-12-19", "2026-12-21", "2026-12-27"],
      schedule: [0, 1],
      todayIso: TODAY,
    });
    expect(streak).toBe(1);
  });

  it("returns zero without a schedule or on an invalid date", () => {
    expect(computeStreak({ completedDates: ["2026-12-27"], schedule: [], todayIso: TODAY })).toBe(0);
    expect(computeStreak({ completedDates: [], schedule: EVERY_DAY, todayIso: "nope" })).toBe(0);
  });
});
