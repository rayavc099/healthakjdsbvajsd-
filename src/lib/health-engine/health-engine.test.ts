import { describe, expect, it } from "vitest";
import {
  calculateBmi,
  calculateBmr,
  calculateMacroTargets,
  calculateRecipeNutrition,
  calculateTdee,
  convertAmount,
  estimateCalorieGoal,
  estimateWaterMl,
  scaleNutrients,
  toGrams,
  waistToHeightRatio,
  waistToHipRatio,
  ACTIVITY_FACTORS,
} from "./index";

describe("BMI (spec 4.2 / 16.1)", () => {
  it("computes weight/height²", () => {
    const r = calculateBmi(70, 170);
    expect(r.bmi).toBeCloseTo(24.22, 2);
    expect(r.category).toBe("normal");
    expect(r.isAdultApplicable).toBe(true);
  });
  it("classifies adult categories at boundaries", () => {
    expect(calculateBmi(50, 170).category).toBe("underweight"); // 17.3
    expect(calculateBmi(85, 170).category).toBe("overweight"); // 29.4
    expect(calculateBmi(100, 170).category).toBe("obese"); // 34.6
  });
  it("does NOT apply adult categories to minors", () => {
    const r = calculateBmi(45, 150, 14);
    expect(r.category).toBeNull();
    expect(r.isAdultApplicable).toBe(false);
  });
  it("rejects invalid input", () => {
    expect(() => calculateBmi(0, 170)).toThrow(RangeError);
    expect(() => calculateBmi(70, -1)).toThrow(RangeError);
  });
});

describe("waist ratios (spec 4.8)", () => {
  it("computes waist-to-height and waist-to-hip", () => {
    expect(waistToHeightRatio(85, 170)).toBeCloseTo(0.5);
    expect(waistToHipRatio({ waistCm: 80, hipCm: 100 })).toBeCloseTo(0.8);
  });
});

describe("BMR Mifflin-St Jeor (spec 4.3 / 16.1)", () => {
  it("male formula", () => {
    expect(calculateBmr({ sex: "male", ageYears: 30, heightCm: 175, weightKg: 70 })).toBeCloseTo(1648.75);
  });
  it("female formula", () => {
    expect(calculateBmr({ sex: "female", ageYears: 30, heightCm: 175, weightKg: 70 })).toBeCloseTo(1482.75);
  });
  it("rejects implausible age", () => {
    expect(() => calculateBmr({ sex: "male", ageYears: 0, heightCm: 175, weightKg: 70 })).toThrow(RangeError);
  });
});

describe("TDEE (spec 4.4 / 16.1)", () => {
  it("uses exact spec activity factors", () => {
    expect(ACTIVITY_FACTORS).toEqual({
      sedentary: 1.2,
      light: 1.375,
      moderate: 1.55,
      active: 1.725,
      very_active: 1.9,
    });
    expect(calculateTdee(1648.75, "moderate")).toBeCloseTo(2555.5625);
  });
});

describe("calorie goal (spec 4.5 v0)", () => {
  it("lose applies −500 adjustment", () => {
    const r = estimateCalorieGoal({ sex: "male", ageYears: 30, heightCm: 175, weightKg: 70 }, "moderate", "lose");
    expect(r.tdee).toBeCloseTo(2555.5625);
    expect(r.goalKcal).toBeCloseTo(2055.5625);
    expect(r.floored).toBe(false);
    expect(r.formulaVersion).toBe("v1");
  });
  it("respects safety floor", () => {
    const r = estimateCalorieGoal({ sex: "female", ageYears: 60, heightCm: 150, weightKg: 45 }, "sedentary", "lose");
    expect(r.goalKcal).toBe(1200);
    expect(r.floored).toBe(true);
  });
});

describe("macros (spec 4.6 v0)", () => {
  it("splits goal kcal into protein/fat/carbs/fiber that sum back", () => {
    const m = calculateMacroTargets(2000, 70, "maintain");
    expect(m.proteinG).toBeCloseTo(98); // 1.4 g/kg × 70
    expect(m.fatG).toBeCloseTo(55.556, 2); // 25% kcal
    expect(m.carbsG).toBeCloseTo(277); // remainder
    expect(m.fiberG).toBeCloseTo(28); // 14g / 1000 kcal
    const sum = m.proteinG * 4 + m.carbsG * 4 + m.fatG * 9;
    expect(sum).toBeCloseTo(2000, 5);
  });
});

describe("unit conversion (spec 5.4 / 16.1)", () => {
  const cookedRice = { cup: 158, tbsp: 12.5, tsp: 4.2 };
  it("converts cup→grams using THIS food's density", () => {
    expect(toGrams(1, "cup", cookedRice)).toBe(158);
    expect(convertAmount(2, "cup", "g", cookedRice)).toBe(316);
    expect(convertAmount(316, "g", "cup", cookedRice)).toBe(2);
  });
  it("converts kg↔g without portions", () => {
    expect(convertAmount(1, "kg", "g", {})).toBe(1000);
  });
  it("throws for undefined unit instead of guessing", () => {
    expect(() => toGrams(1, "slice", cookedRice)).toThrow(RangeError);
  });
});

describe("nutrients & recipe (spec 5.3/5.7 / 16.1)", () => {
  it("scales per-100g values", () => {
    const s = scaleNutrients({ kcal: 130, proteinG: 2.7, carbsG: 28, fatG: 0.3, fiberG: 0.4 }, 250);
    expect(s.kcal).toBeCloseTo(325);
    expect(s.carbsG).toBeCloseTo(70);
  });
  it("recipe total = sum of ingredients, per-serving = total/servings", () => {
    const r = calculateRecipeNutrition(
      [
        { per100g: { kcal: 130, proteinG: 2.7, carbsG: 28, fatG: 0.3, fiberG: 0.4 }, grams: 250 }, // cooked rice
        { per100g: { kcal: 165, proteinG: 31, carbsG: 0, fatG: 3.6, fiberG: 0 }, grams: 150 }, // chicken
      ],
      2,
    );
    expect(r.kcal).toBeCloseTo(572.5);
    expect(r.perServing.kcal).toBeCloseTo(286.25);
    expect(r.perServing.proteinG).toBeCloseTo((2.7 * 2.5 + 31 * 1.5) / 2);
  });
  it("rejects empty recipe / bad servings", () => {
    expect(() => calculateRecipeNutrition([], 2)).toThrow(RangeError);
    expect(() => calculateRecipeNutrition([{ per100g: { kcal: 1, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 }, grams: 100 }], 0)).toThrow(RangeError);
  });
});

describe("water estimate (spec 7)", () => {
  it("35 ml/kg + activity bonus, rounded to 50ml", () => {
    expect(estimateWaterMl(70, "moderate")).toBe(2850); // 2450 + 400
    expect(estimateWaterMl(70, "sedentary")).toBe(2450);
  });
});
