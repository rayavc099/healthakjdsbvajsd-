import type { ActivityLevel, BodyProfileInput, GoalType } from "./types";
import { assertPositive } from "./bmi";

/**
 * Energy estimation (spec 4.3–4.5).
 * - BMR: Mifflin-St Jeor (spec formula).
 * - TDEE: BMR × activity factor (spec table 2, exact factors).
 * - Calorie goal: v0 ADJUSTMENT ASSUMPTIONS (lose −500, gain +300, muscle +250 kcal/day),
 *   floored for safety. These constants are versioned and pending dietitian review (D-09);
 *   the Adaptive Energy Engine (spec 4.5) recalibrates later from real user data.
 * - These are ESTIMATES, never presented as measurements.
 */
export const FORMULA_VERSION = "v1";

export const ACTIVITY_FACTORS: Record<ActivityLevel, number> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
  very_active: 1.9,
};

const GOAL_ADJUSTMENT_KCAL: Record<GoalType, number> = {
  lose: -500,
  maintain: 0,
  gain: 300,
  muscle: 250,
};

/** Safety floors for goal calories (v0 assumption, pending D-09 review). */
const GOAL_FLOOR_KCAL: Record<BodyProfileInput["sex"], number> = {
  female: 1200,
  male: 1500,
};

export function calculateBmr({ sex, ageYears, heightCm, weightKg }: BodyProfileInput): number {
  assertPositive(weightKg, "weightKg");
  assertPositive(heightCm, "heightCm");
  if (!Number.isFinite(ageYears) || ageYears <= 0 || ageYears > 120) {
    throw new RangeError(`ageYears out of plausible range: ${ageYears}`);
  }
  const base = 10 * weightKg + 6.25 * heightCm - 5 * ageYears;
  return sex === "male" ? base + 5 : base - 161;
}

export function calculateTdee(bmr: number, activityLevel: ActivityLevel): number {
  assertPositive(bmr, "bmr");
  const factor = ACTIVITY_FACTORS[activityLevel];
  if (factor === undefined) throw new RangeError(`unknown activityLevel: ${activityLevel}`);
  return bmr * factor;
}

export interface CalorieGoalResult {
  bmr: number;
  tdee: number;
  goalKcal: number;
  adjustmentKcal: number;
  /** true when the safety floor was applied (goal raised above tdee+adjustment) */
  floored: boolean;
  formulaVersion: string;
  estimateNote: string;
}

export function estimateCalorieGoal(
  profile: BodyProfileInput,
  activityLevel: ActivityLevel,
  goal: GoalType,
): CalorieGoalResult {
  const bmr = calculateBmr(profile);
  const tdee = calculateTdee(bmr, activityLevel);
  const adjustment = GOAL_ADJUSTMENT_KCAL[goal];
  const rawGoal = tdee + adjustment;
  const floor = GOAL_FLOOR_KCAL[profile.sex];
  const goalKcal = Math.max(rawGoal, floor);
  return {
    bmr,
    tdee,
    goalKcal,
    adjustmentKcal: adjustment,
    floored: goalKcal > rawGoal,
    formulaVersion: FORMULA_VERSION,
    estimateNote:
      "هدف کالری تخمین اولیه است و با داده واقعی ثبت‌شده کاربر در موتور تطبیقی کالیبره می‌شود؛ عدد ثابت همیشگی نیست.",
  };
}

/**
 * Daily water estimate (spec section 7). v0 assumption: 35 ml/kg + activity bonus.
 * This is a general adjustable guide, NEVER a medical prescription;
 * users with fluid restrictions must set it manually (handled in profile/UI).
 */
const WATER_ACTIVITY_BONUS_ML: Record<ActivityLevel, number> = {
  sedentary: 0,
  light: 200,
  moderate: 400,
  active: 600,
  very_active: 800,
};

export function estimateWaterMl(weightKg: number, activityLevel: ActivityLevel): number {
  assertPositive(weightKg, "weightKg");
  const bonus = WATER_ACTIVITY_BONUS_ML[activityLevel];
  if (bonus === undefined) throw new RangeError(`unknown activityLevel: ${activityLevel}`);
  return Math.round((weightKg * 35 + bonus) / 50) * 50; // round to nearest 50 ml
}
