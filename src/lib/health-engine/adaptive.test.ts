/**
 * P5-T05 — Adaptive Energy Engine unit tests (spec 4.5).
 *
 * Calibration is a deterministic energy-balance identity; the tests pin
 * both the numbers and the honesty of the confidence levels.
 */
import { describe, expect, it } from "vitest";
import {
  ENERGY_DENSITY_KCAL_PER_KG,
  MIN_LOGGED_DAYS,
  adaptiveEnergySummary,
  calibrateTdee,
} from "./adaptive";

const BASE = {
  avgIntakeKcalPerDay: 2000,
  changePerWeekKg: null,
  loggedDays: 20,
  weightDays: 0,
};

describe("calibrateTdee (P5-T05)", () => {
  it("is unavailable with no logged data", () => {
    const r = calibrateTdee({ ...BASE, avgIntakeKcalPerDay: 0, loggedDays: 0 });
    expect(r.available).toBe(false);
    expect(r.tdeeKcal).toBeNull();
    expect(r.method).toBe("insufficient-data");
    expect(r.noteFa).toContain("داده");
  });

  it("is unavailable below the minimum logged days", () => {
    const r = calibrateTdee({ ...BASE, loggedDays: MIN_LOGGED_DAYS - 1 });
    expect(r.available).toBe(false);
    expect(r.method).toBe("insufficient-data");
    expect(r.tdeeKcal).toBeNull();
  });

  it("calibrates from intake alone when weight data is missing", () => {
    const r = calibrateTdee({ ...BASE, changePerWeekKg: null, weightDays: 0 });
    expect(r.available).toBe(true);
    expect(r.method).toBe("calibrated");
    expect(r.tdeeKcal).toBeCloseTo(2000, 0);
    expect(r.confidence).toBe("medium");
  });

  it("adds the trend correction: losing weight means higher TDEE", () => {
    // 0.5 kg/week loss ≈ 0.5 × 7700 / 7 = 550 kcal/day of extra burn.
    const r = calibrateTdee({
      ...BASE,
      changePerWeekKg: -0.5,
      weightDays: 14,
    });
    expect(r.available).toBe(true);
    expect(r.tdeeKcal).toBeCloseTo(2000 + 550, -1);
  });

  it("subtracts the trend correction: gaining weight means lower TDEE", () => {
    const r = calibrateTdee({
      ...BASE,
      changePerWeekKg: 0.4,
      weightDays: 14,
    });
    expect(r.available).toBe(true);
    expect(r.tdeeKcal).toBeCloseTo(2000 - (0.4 * ENERGY_DENSITY_KCAL_PER_KG) / 7, -1);
  });

  it("treats a near-flat weight change as no correction", () => {
    const r = calibrateTdee({
      ...BASE,
      changePerWeekKg: -0.02,
      weightDays: 14,
    });
    expect(r.available).toBe(true);
    expect(r.tdeeKcal).toBeCloseTo(2000, 0);
  });

  it("confidence rises with logged days", () => {
    const low = calibrateTdee({ ...BASE, loggedDays: 10 });
    const med = calibrateTdee({ ...BASE, loggedDays: 20 });
    const high = calibrateTdee({ ...BASE, loggedDays: 40 });
    expect(low.confidence).toBe("low");
    expect(med.confidence).toBe("medium");
    expect(high.confidence).toBe("high");
  });

  it("rejects insane intake values", () => {
    const r = calibrateTdee({ ...BASE, avgIntakeKcalPerDay: -5 });
    expect(r.available).toBe(false);
    const r2 = calibrateTdee({ ...BASE, avgIntakeKcalPerDay: 99999 });
    expect(r2.available).toBe(false);
  });
});

describe("adaptiveEnergySummary (P5-T05)", () => {
  const profile = { sex: "male" as const, ageYears: 30, heightCm: 175, weightKg: 80 };

  it("reports the formula TDEE when calibration is unavailable", () => {
    const r = adaptiveEnergySummary(profile, "light", { ...BASE, loggedDays: 0 });
    expect(r.available).toBe(false);
    expect(r.method).toBe("insufficient-data");
    expect(r.formulaTdeeKcal).toBeGreaterThan(0);
    expect(r.bmrKcal).toBeGreaterThan(0);
  });

  it("bounds the calibrated number around the formula estimate", () => {
    const profile80 = { sex: "male" as const, ageYears: 30, heightCm: 175, weightKg: 80 };
    const r = adaptiveEnergySummary(profile80, "light", {
      avgIntakeKcalPerDay: 3000,
      changePerWeekKg: -1.5,
      loggedDays: 30,
      weightDays: 20,
    });
    expect(r.available).toBe(true);
    // calibrated raw would be 3000 + 1628 = 4628 — must be bounded near formula TDEE.
    const formula = r.formulaTdeeKcal;
    expect(r.tdeeKcal).toBeLessThanOrEqual(formula * 1.5 + 1);
    expect(r.tdeeKcal).toBeGreaterThanOrEqual(Math.max(formula * 0.5 - 1, 0));
    expect(r.confidence).toBe("high");
  });

  it("rounds BMR and formula TDEE", () => {
    const r = adaptiveEnergySummary(profile, "moderate", BASE);
    expect(Number.isInteger(r.bmrKcal)).toBe(true);
    expect(Number.isInteger(r.formulaTdeeKcal)).toBe(true);
  });
});
