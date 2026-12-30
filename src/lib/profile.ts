/**
 * Onboarding/profile input validation (shared by UI and API, P1-T02).
 * Pure functions — no DB, no DOM. Error messages are Persian for the UI.
 */
import type { ActivityLevel, GoalType, SexForFormula } from "./health-engine";
import { jalaliToISODate, ageInYearsAt } from "./jalali";

export interface OnboardingInput {
  sexForFormula: SexForFormula;
  /** Jalali birth date as entered by the user. */
  birthJalali: { jy: number; jm: number; jd: number };
  heightCm: number;
  currentWeightKg: number;
  goalType: GoalType;
  targetWeightKg?: number | null;
  activityLevel: ActivityLevel;
  sessionsPerWeek: number;
  dietaryRestrictions?: string[];
  allergies?: string[];
  foodPreferences?: string[];
}

export interface ValidatedOnboarding {
  birthDateIso: string;
  ageYears: number;
  input: OnboardingInput;
}

export const ACTIVITY_LEVELS_FA: Array<{ key: ActivityLevel; label: string; hint: string }> = [
  { key: "sedentary", label: "کم‌تحرک", hint: "پشت‌میز و بدون ورزش منظم" },
  { key: "light", label: "فعالیت سبک", hint: "پیاده‌روی سبک چند بار در هفته" },
  { key: "moderate", label: "متوسط", hint: "ورزش ۲ تا ۳ بار در هفته" },
  { key: "active", label: "زیاد", hint: "ورزش منظم بیشتر هفته" },
  { key: "very_active", label: "بسیار زیاد", hint: "ورزش سنگین یا کار بدنی روزانه" },
];

export const GOALS_FA: Array<{ key: GoalType; label: string; hint: string }> = [
  { key: "lose", label: "کاهش وزن", hint: "کالری کمتر از مصرف روزانه" },
  { key: "maintain", label: "حفظ وزن", hint: "ثابت نگه‌داشتن وضعیت فعلی" },
  { key: "gain", label: "افزایش وزن", hint: "مازاد کالری کنترل‌شده" },
  { key: "muscle", label: "عضله‌سازی", hint: "تمرین + کالری و پروتئین کافی" },
];

export function validateOnboarding(input: OnboardingInput, now: Date = new Date()): ValidatedOnboarding {
  const errors: string[] = [];
  if (input.sexForFormula !== "male" && input.sexForFormula !== "female") errors.push("جنسیت فرمول محاسباتی مشخص نیست");
  if (!Number.isFinite(input.heightCm) || input.heightCm < 80 || input.heightCm > 230) errors.push("قد باید بین ۸۰ تا ۲۳۰ سانتی‌متر باشد");
  if (!Number.isFinite(input.currentWeightKg) || input.currentWeightKg < 20 || input.currentWeightKg > 400) errors.push("وزن باید بین ۲۰ تا ۴۰۰ کیلوگرم باشد");
  if (!["lose", "maintain", "gain", "muscle"].includes(input.goalType)) errors.push("هدف انتخاب نشده است");
  if (!ACTIVITY_LEVELS_FA.some((a) => a.key === input.activityLevel)) errors.push("سطح فعالیت انتخاب نشده است");
  if (!Number.isInteger(input.sessionsPerWeek) || input.sessionsPerWeek < 0 || input.sessionsPerWeek > 7) errors.push("تعداد جلسات ورزش هفتگی باید بین ۰ تا ۷ باشد");
  if (input.targetWeightKg != null && (!Number.isFinite(input.targetWeightKg) || input.targetWeightKg < 20 || input.targetWeightKg > 400)) errors.push("وزن هدف نامعتبر است");

  let birthDateIso = "";
  let ageYears = 0;
  try {
    birthDateIso = jalaliToISODate(input.birthJalali.jy, input.birthJalali.jm, input.birthJalali.jd);
    ageYears = ageInYearsAt(birthDateIso, now);
    if (ageYears < 5 || ageYears > 120) errors.push("سن باید بین ۵ تا ۱۲۰ سال باشد");
  } catch {
    errors.push("تاریخ تولد شمسی نامعتبر است");
  }
  if (errors.length > 0) {
    const err = new Error(errors.join("؛ "));
    (err as Error & { faErrors?: string[] }).faErrors = errors;
    throw err;
  }
  return { birthDateIso, ageYears, input };
}

/* ------------------------------------------------------- profile updates */

export interface ProfileUpdateInput {
  heightCm?: number;
  currentWeightKg?: number;
  waistCm?: number | null;
  hipCm?: number | null;
  neckCm?: number | null;
  bodyFatPercent?: number | null;
  activityLevel?: ActivityLevel;
  dietaryRestrictions?: string[] | null;
  allergies?: string[] | null;
  foodPreferences?: string[] | null;
  /** Self-declared medical notes — only with explicit consent (spec 4.1). */
  medicalConditionsNote?: string | null;
  /** When the user declares a fluid limit, the water goal becomes manual. */
  fluidRestrictionMl?: number | null;
}

export interface ProfileUpdateIssue {
  path: string;
  messageFa: string;
}

const MAX_TEXT_LENGTH = 2000;

function optionalNumber(
  value: number | null | undefined,
  path: string,
  min: number,
  max: number,
  labelFa: string,
  issues: ProfileUpdateIssue[],
): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) {
    issues.push({ path, messageFa: `${labelFa} باید بین ${min} تا ${max} باشد.` });
    return undefined;
  }
  return n;
}

function optionalStringList(
  value: string[] | null | undefined,
  path: string,
  labelFa: string,
  issues: ProfileUpdateIssue[],
): string[] | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (!Array.isArray(value)) {
    issues.push({ path, messageFa: `${labelFa} باید فهرست باشد.` });
    return undefined;
  }
  const clean = value
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim())
    .filter((v) => v.length > 0)
    .slice(0, 50);
  if (clean.some((v) => v.length > MAX_TEXT_LENGTH)) {
    issues.push({ path, messageFa: `${labelFa} بیش از حد طولانی است.` });
    return undefined;
  }
  return clean;
}

/**
 * Validate a profile patch (P1-T09 «ویرایش پروفایل»).
 * Only the provided fields are validated; the rest stay untouched.
 */
export function validateProfileUpdate(input: ProfileUpdateInput): {
  valid: boolean;
  value: ProfileUpdateInput | null;
  issues: ProfileUpdateIssue[];
} {
  const issues: ProfileUpdateIssue[] = [];
  const value: ProfileUpdateInput = {};

  if (input.heightCm !== undefined) {
    const h = Number(input.heightCm);
    if (!Number.isFinite(h) || h < 80 || h > 230) {
      issues.push({ path: "heightCm", messageFa: "قد باید بین ۸۰ تا ۲۳۰ سانتی‌متر باشد." });
    } else {
      value.heightCm = h;
    }
  }

  if (input.currentWeightKg !== undefined) {
    const w = Number(input.currentWeightKg);
    if (!Number.isFinite(w) || w < 20 || w > 400) {
      issues.push({ path: "currentWeightKg", messageFa: "وزن باید بین ۲۰ تا ۴۰۰ کیلوگرم باشد." });
    } else {
      value.currentWeightKg = w;
    }
  }

  const waist = optionalNumber(input.waistCm, "waistCm", 30, 250, "دور کمر", issues);
  if (waist !== undefined) value.waistCm = waist;
  const hip = optionalNumber(input.hipCm, "hipCm", 30, 250, "دور باسن", issues);
  if (hip !== undefined) value.hipCm = hip;
  const neck = optionalNumber(input.neckCm, "neckCm", 20, 100, "دور گردن", issues);
  if (neck !== undefined) value.neckCm = neck;
  const bodyFat = optionalNumber(input.bodyFatPercent, "bodyFatPercent", 3, 70, "درصد چربی", issues);
  if (bodyFat !== undefined) value.bodyFatPercent = bodyFat;
  const fluid = optionalNumber(input.fluidRestrictionMl, "fluidRestrictionMl", 0, 8000, "محدودیت مایعات", issues);
  if (fluid !== undefined) value.fluidRestrictionMl = fluid;

  if (input.activityLevel !== undefined) {
    if (!ACTIVITY_LEVELS_FA.some((a) => a.key === input.activityLevel)) {
      issues.push({ path: "activityLevel", messageFa: "سطح فعالیت انتخاب نشده است." });
    } else {
      value.activityLevel = input.activityLevel;
    }
  }

  const restrictions = optionalStringList(
    input.dietaryRestrictions,
    "dietaryRestrictions",
    "محدودیت غذایی",
    issues,
  );
  if (restrictions !== undefined) value.dietaryRestrictions = restrictions;
  const allergies = optionalStringList(input.allergies, "allergies", "آلرژی", issues);
  if (allergies !== undefined) value.allergies = allergies;
  const prefs = optionalStringList(input.foodPreferences, "foodPreferences", "ترجیح غذایی", issues);
  if (prefs !== undefined) value.foodPreferences = prefs;

  if (input.medicalConditionsNote !== undefined) {
    if (input.medicalConditionsNote === null) {
      value.medicalConditionsNote = null;
    } else if (typeof input.medicalConditionsNote !== "string") {
      issues.push({ path: "medicalConditionsNote", messageFa: "یادداشت پزشکی معتبر نیست." });
    } else if (input.medicalConditionsNote.length > MAX_TEXT_LENGTH) {
      issues.push({ path: "medicalConditionsNote", messageFa: "یادداشت پزشکی بیش از حد طولانی است." });
    } else {
      value.medicalConditionsNote = input.medicalConditionsNote.trim();
    }
  }

  return { valid: issues.length === 0, value: issues.length === 0 ? value : null, issues };
}

/* ----------------------------------------------------------- goal updates */

export interface GoalUpdateInput {
  goalType: GoalType;
  targetWeightKg?: number | null;
  activityLevel: ActivityLevel;
  sessionsPerWeek: number;
}

export interface GoalUpdateIssue {
  path: string;
  messageFa: string;
}

/** Validate a goal change (P1-T09 «ویرایش هدف»). */
export function validateGoalUpdate(input: GoalUpdateInput): {
  valid: boolean;
  value: GoalUpdateInput | null;
  issues: GoalUpdateIssue[];
} {
  const issues: GoalUpdateIssue[] = [];

  if (!GOALS_FA.some((g) => g.key === input.goalType)) {
    issues.push({ path: "goalType", messageFa: "هدف انتخاب نشده است." });
  }
  if (!ACTIVITY_LEVELS_FA.some((a) => a.key === input.activityLevel)) {
    issues.push({ path: "activityLevel", messageFa: "سطح فعالیت انتخاب نشده است." });
  }
  if (!Number.isInteger(input.sessionsPerWeek) || input.sessionsPerWeek < 0 || input.sessionsPerWeek > 7) {
    issues.push({ path: "sessionsPerWeek", messageFa: "تعداد جلسات ورزش هفتگی باید بین ۰ تا ۷ باشد." });
  }
  if (
    input.targetWeightKg !== undefined &&
    input.targetWeightKg !== null &&
    (!Number.isFinite(input.targetWeightKg) ||
      input.targetWeightKg < 20 ||
      input.targetWeightKg > 400)
  ) {
    issues.push({ path: "targetWeightKg", messageFa: "وزن هدف نامعتبر است." });
  }

  return { valid: issues.length === 0, value: issues.length === 0 ? input : null, issues };
}
