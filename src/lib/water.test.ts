import { describe, expect, it } from "vitest";
import {
  countsTowardGoal,
  defaultWaterPreferences,
  isBeverageType,
  MAX_GLASS_ML,
  MAX_GOAL_ML,
  MIN_GLASS_ML,
  MIN_GOAL_ML,
  reminderState,
  validateWaterPreferences,
} from "./water";

describe("beverage types (P1-T07)", () => {
  it("accepts the documented categories", () => {
    for (const type of ["water", "tea", "coffee", "juice", "other"]) {
      expect(isBeverageType(type)).toBe(true);
    }
    expect(isBeverageType("soda")).toBe(false);
    expect(isBeverageType(null)).toBe(false);
  });

  it("counts only plain water toward the goal (spec 7)", () => {
    expect(countsTowardGoal("water")).toBe(true);
    expect(countsTowardGoal("tea")).toBe(false);
    expect(countsTowardGoal("coffee")).toBe(false);
    expect(countsTowardGoal("juice")).toBe(false);
  });
});

describe("validateWaterPreferences", () => {
  it("defaults to the engine estimate (no manual goal)", () => {
    const r = validateWaterPreferences({});
    expect(r.valid).toBe(true);
    expect(r.preferences?.goalMl).toBeNull();
    expect(r.preferences?.glassMl).toBe(250);
    expect(r.preferences?.reminderEnabled).toBe(false);
  });

  it("accepts a manual goal and rounds it to 50 ml", () => {
    const r = validateWaterPreferences({ goalMl: 2310 });
    expect(r.valid).toBe(true);
    expect(r.preferences?.goalMl).toBe(2300);
  });

  it("rejects a goal outside the safe range", () => {
    expect(validateWaterPreferences({ goalMl: MIN_GOAL_ML - 1 }).valid).toBe(false);
    expect(validateWaterPreferences({ goalMl: MAX_GOAL_ML + 1 }).valid).toBe(false);
  });

  it("accepts a personal glass size", () => {
    const r = validateWaterPreferences({ glassMl: 330 });
    expect(r.valid).toBe(true);
    expect(r.preferences?.glassMl).toBe(330);
  });

  it("rejects an unreasonable glass size", () => {
    expect(validateWaterPreferences({ glassMl: MIN_GLASS_ML - 1 }).valid).toBe(false);
    expect(validateWaterPreferences({ glassMl: MAX_GLASS_ML + 1 }).valid).toBe(false);
  });

  it("keeps only valid quick amounts", () => {
    const r = validateWaterPreferences({ quickAmountsMl: [200, 500, 99999] });
    expect(r.valid).toBe(false);
  });

  it("accepts a list of quick amounts", () => {
    const r = validateWaterPreferences({ quickAmountsMl: [200, 500, 750] });
    expect(r.valid).toBe(true);
    expect(r.preferences?.quickAmountsMl).toEqual([200, 500, 750]);
  });

  it("rejects a reminder window that ends before it starts", () => {
    const r = validateWaterPreferences({ reminderEnabled: true, reminderStartHour: 20, reminderEndHour: 8 });
    expect(r.valid).toBe(false);
    expect(r.issues.some((i) => i.path === "reminderEndHour")).toBe(true);
  });

  it("rejects an out-of-range reminder hour", () => {
    expect(validateWaterPreferences({ reminderStartHour: 24 }).valid).toBe(false);
    expect(validateWaterPreferences({ reminderEndHour: -1 }).valid).toBe(false);
  });

  it("rejects a reminder interval that is too short", () => {
    expect(validateWaterPreferences({ reminderIntervalMinutes: 5 }).valid).toBe(false);
    expect(validateWaterPreferences({ reminderIntervalMinutes: 60 }).valid).toBe(true);
  });
});

describe("reminderState (P1-T07 in-app reminder)", () => {
  const prefs = {
    ...defaultWaterPreferences(),
    reminderEnabled: true,
    reminderStartHour: 8,
    reminderEndHour: 22,
    reminderIntervalMinutes: 120,
  };

  it("does not remind when the reminder is off", () => {
    const r = reminderState({ ...prefs, reminderEnabled: false }, 10, 0, 0, 2000);
    expect(r.due).toBe(false);
    expect(r.messageFa).toBeNull();
  });

  it("reminds inside the window when the user is behind the goal", () => {
    const r = reminderState(prefs, 10, 0, 500, 2000);
    expect(r.due).toBe(true);
    expect(r.messageFa).toContain("۱۵۰۰");
  });

  it("does not remind outside the window", () => {
    expect(reminderState(prefs, 6, 0, 0, 2000).due).toBe(false);
    expect(reminderState(prefs, 23, 0, 0, 2000).due).toBe(false);
  });

  it("does not remind when the goal is already reached", () => {
    const r = reminderState(prefs, 10, 0, 2000, 2000);
    expect(r.due).toBe(false);
  });

  it("only nudges in the first minutes of each interval slot", () => {
    expect(reminderState(prefs, 8, 5, 0, 2000).due).toBe(true);
    expect(reminderState(prefs, 8, 45, 0, 2000).due).toBe(false);
    expect(reminderState(prefs, 10, 5, 0, 2000).due).toBe(true);
    expect(reminderState(prefs, 10, 45, 0, 2000).due).toBe(false);
  });
});
