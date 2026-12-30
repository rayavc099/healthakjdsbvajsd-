import { describe, expect, it } from "vitest";
import { validateOnboarding, type OnboardingInput } from "./profile";

const BASE: OnboardingInput = {
  sexForFormula: "female",
  birthJalali: { jy: 1375, jm: 3, jd: 10 },
  heightCm: 168,
  currentWeightKg: 65,
  goalType: "lose",
  targetWeightKg: 58,
  activityLevel: "moderate",
  sessionsPerWeek: 3,
};

describe("validateOnboarding", () => {
  it("accepts a valid profile and converts Jalali birth date", () => {
    const now = new Date(2026, 11, 27);
    const r = validateOnboarding(BASE, now);
    expect(r.birthDateIso).toBe("1996-05-30"); // 1375/03/10
    expect(r.ageYears).toBe(30);
  });
  it("rejects implausible height/weight/goal", () => {
    expect(() => validateOnboarding({ ...BASE, heightCm: 40 })).toThrow();
    expect(() => validateOnboarding({ ...BASE, currentWeightKg: 1000 })).toThrow();
    expect(() => validateOnboarding({ ...BASE, sessionsPerWeek: 9 })).toThrow();
  });
  it("rejects invalid Jalali birth date (esfand 30 in common year)", () => {
    expect(() => validateOnboarding({ ...BASE, birthJalali: { jy: 1404, jm: 12, jd: 30 } })).toThrow();
  });
});
