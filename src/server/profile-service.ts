import { eq } from "drizzle-orm";
import { getDb } from "@/data/db";
import { userGoals, userProfiles, weightLogs } from "@/data/schema";
import type { OnboardingInput, ValidatedOnboarding } from "@/lib/profile";
import { hasConsent } from "@/server/settings-service";
import {
  calculateBmi,
  calculateMacroTargets,
  estimateCalorieGoal,
  estimateWaterMl,
  FORMULA_VERSION,
} from "@/lib/health-engine";
import { ageInYearsAt } from "@/lib/jalali";

/** Build the engine summary shown right after onboarding (spec 10.6 last step). */
export function buildHealthSummary(validated: ValidatedOnboarding) {
  const { input, ageYears } = validated;
  const profile = {
    sex: input.sexForFormula,
    ageYears,
    heightCm: input.heightCm,
    weightKg: input.currentWeightKg,
  };
  const bmi = calculateBmi(input.currentWeightKg, input.heightCm, ageYears);
  const energy = estimateCalorieGoal(profile, input.activityLevel, input.goalType);
  const macros = calculateMacroTargets(energy.goalKcal, input.currentWeightKg, input.goalType);
  return {
    bmi: bmi.bmi,
    bmiCategory: bmi.category,
    bmr: energy.bmr,
    estimatedTdee: energy.tdee,
    goalKcal: energy.goalKcal,
    floored: energy.floored,
    macros,
    waterGoalMl: estimateWaterMl(input.currentWeightKg, input.activityLevel),
    formulaVersion: FORMULA_VERSION,
    ageYears,
  };
}

export type HealthSummary = ReturnType<typeof buildHealthSummary>;

/**
 * Persist onboarding (or re-onboarding): upsert profile, supersede previous goal,
 * insert new goal with engine snapshot, and record the initial weight.
 */
export async function saveOnboarding(userId: string, rawInput: OnboardingInput, validated: ValidatedOnboarding) {
  const db = getDb();
  const summary = buildHealthSummary(validated);
  const now = new Date();
  const profileValues = {
    sexForFormula: rawInput.sexForFormula,
    birthDate: validated.birthDateIso,
    heightCm: rawInput.heightCm,
    currentWeightKg: rawInput.currentWeightKg,
    activityLevel: rawInput.activityLevel,
    dietaryRestrictionsJson: rawInput.dietaryRestrictions ? JSON.stringify(rawInput.dietaryRestrictions) : null,
    allergiesJson: rawInput.allergies ? JSON.stringify(rawInput.allergies) : null,
    foodPreferencesJson: rawInput.foodPreferences ? JSON.stringify(rawInput.foodPreferences) : null,
  };

  const existing = await db.select().from(userProfiles).where(eq(userProfiles.userId, userId)).limit(1);
  if (existing.length > 0) {
    await db.update(userProfiles).set({ ...profileValues, updatedAt: now }).where(eq(userProfiles.userId, userId));
  } else {
    await db.insert(userProfiles).values({
      id: crypto.randomUUID(),
      userId,
      ...profileValues,
      consentHealthDataAt: now,
    });
  }

  // Supersede previous current goals (traceability, spec 14.5)
  const goals = await db.select().from(userGoals).where(eq(userGoals.userId, userId));
  for (const g of goals.filter((x) => x.supersededAt == null)) {
    await db.update(userGoals).set({ supersededAt: now }).where(eq(userGoals.id, g.id));
  }
  await db.insert(userGoals).values({
    id: crypto.randomUUID(),
    userId,
    goalType: rawInput.goalType,
    targetWeightKg: rawInput.targetWeightKg ?? null,
    activityLevel: rawInput.activityLevel,
    sessionsPerWeek: rawInput.sessionsPerWeek,
    estimatedBmr: summary.bmr,
    estimatedTdee: summary.estimatedTdee,
    goalKcal: summary.goalKcal,
    formulaVersion: FORMULA_VERSION,
    effectiveFrom: now,
  });

  await db.insert(weightLogs).values({
    id: crypto.randomUUID(),
    userId,
    weightKg: rawInput.currentWeightKg,
    measuredAt: now,
    source: "manual",
  });

  return summary;
}

export function summaryFromStoredProfile(
  profile: typeof userProfiles.$inferSelect,
  goal: typeof userGoals.$inferSelect | null,
): HealthSummary | null {
  if (!goal) return null;
  const ageYears = ageInYearsAt(profile.birthDate);
  const weight = profile.currentWeightKg ?? goal.targetWeightKg ?? 70;
  const validated: ValidatedOnboarding = {
    birthDateIso: profile.birthDate,
    ageYears,
    input: {
      sexForFormula: profile.sexForFormula as "male" | "female",
      birthJalali: { jy: 1370, jm: 1, jd: 1 }, // unused by summary builder
      heightCm: profile.heightCm,
      currentWeightKg: weight,
      goalType: goal.goalType as OnboardingInput["goalType"],
      activityLevel: profile.activityLevel as OnboardingInput["activityLevel"],
      sessionsPerWeek: goal.sessionsPerWeek ?? 0,
    },
  };
  return buildHealthSummary(validated);
}

/* --------------------------------------------- profile & goal editing (T09) */

/**
 * Update the health profile (P1-T09 «ویرایش پروفایل»).
 *
 * The medical note is only stored when the user granted the health-data
 * consent — the app never keeps a declared medical condition silently.
 *//**
 * The allergy entries the user declared, as free text.
 *
 * The onboarding offers Persian labels («شیر», «مغزها (بادام، گردو…)» …) and
 * the user can type anything, so the caller maps these onto the recipe
 * allergen vocabulary with `matchUserAllergens`. A user without a profile has
 * no declared allergies — an empty list, never a guess.
 */
export async function getUserAllergies(userId: string): Promise<string[]> {
  const db = getDb();
  const [profile] = await db
    .select({ allergiesJson: userProfiles.allergiesJson })
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId))
    .limit(1);
  if (!profile?.allergiesJson) return [];
  try {
    const parsed = JSON.parse(profile.allergiesJson);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === "string");
  } catch {
    return [];
  }
}

export async function updateProfile(
  userId: string,
  patch: {
    heightCm?: number;
    currentWeightKg?: number;
    waistCm?: number | null;
    hipCm?: number | null;
    neckCm?: number | null;
    bodyFatPercent?: number | null;
    activityLevel?: string;
    dietaryRestrictions?: string[] | null;
    allergies?: string[] | null;
    foodPreferences?: string[] | null;
    medicalConditionsNote?: string | null;
    fluidRestrictionMl?: number | null;
  },
): Promise<{ ok: true; profile: typeof userProfiles.$inferSelect } | { ok: false; messageFa: string }> {
  const db = getDb();
  const values: Record<string, unknown> = {};

  if (patch.heightCm !== undefined) values.heightCm = patch.heightCm;
  if (patch.currentWeightKg !== undefined) values.currentWeightKg = patch.currentWeightKg;
  if (patch.waistCm !== undefined) values.waistCm = patch.waistCm;
  if (patch.hipCm !== undefined) values.hipCm = patch.hipCm;
  if (patch.neckCm !== undefined) values.neckCm = patch.neckCm;
  if (patch.bodyFatPercent !== undefined) values.bodyFatPercent = patch.bodyFatPercent;
  if (patch.activityLevel !== undefined) values.activityLevel = patch.activityLevel;
  if (patch.fluidRestrictionMl !== undefined) values.fluidRestrictionMl = patch.fluidRestrictionMl;
  if (patch.dietaryRestrictions !== undefined) {
    values.dietaryRestrictionsJson = patch.dietaryRestrictions
      ? JSON.stringify(patch.dietaryRestrictions)
      : null;
  }
  if (patch.allergies !== undefined) {
    values.allergiesJson = patch.allergies ? JSON.stringify(patch.allergies) : null;
  }
  if (patch.foodPreferences !== undefined) {
    values.foodPreferencesJson = patch.foodPreferences ? JSON.stringify(patch.foodPreferences) : null;
  }
  if (patch.medicalConditionsNote !== undefined) {
    const consented = await hasConsent(userId, "health_data");
    if (!consented) {
      return {
        ok: false,
        messageFa:
          "برای ثبت یادداشت پزشکی باید رضایت «داده‌های سلامت» فعال باشد.",
      };
    }
    values.medicalConditionsNote = patch.medicalConditionsNote;
  }

  if (Object.keys(values).length === 0) {
    return { ok: false, messageFa: "فیلد قابل ویرایشی ارسال نشد." };
  }

  values.updatedAt = new Date();
  const [updated] = await db
    .update(userProfiles)
    .set(values)
    .where(eq(userProfiles.userId, userId))
    .returning();
  if (!updated) return { ok: false, messageFa: "پروفایل سلامت یافت نشد." };
  return { ok: true, profile: updated };
}

/**
 * Change the goal (P1-T09 «ویرایش هدف»).
 *
 * A goal change NEVER overwrites the old row: the previous goal is
 * superseded and a NEW row is inserted with a fresh engine snapshot, so past
 * advice stays reproducible (spec 14.5).
 */
export async function updateGoal(
  userId: string,
  input: {
    goalType: string;
    targetWeightKg?: number | null;
    activityLevel: string;
    sessionsPerWeek: number;
  },
): Promise<
  | { ok: true; goal: typeof userGoals.$inferSelect; summary: HealthSummary }
  | { ok: false; messageFa: string }
> {
  const db = getDb();
  const profile = await db.select().from(userProfiles).where(eq(userProfiles.userId, userId)).limit(1);
  if (profile.length === 0) return { ok: false, messageFa: "پروفایل سلامت یافت نشد." };
  const p = profile[0];

  const ageYears = ageInYearsAt(p.birthDate);
  const weight = p.currentWeightKg ?? 70;
  const validated: ValidatedOnboarding = {
    birthDateIso: p.birthDate,
    ageYears,
    input: {
      sexForFormula: p.sexForFormula as "male" | "female",
      birthJalali: { jy: 1370, jm: 1, jd: 1 },
      heightCm: p.heightCm,
      currentWeightKg: weight,
      goalType: input.goalType as OnboardingInput["goalType"],
      activityLevel: input.activityLevel as OnboardingInput["activityLevel"],
      sessionsPerWeek: input.sessionsPerWeek,
    },
  };
  const summary = buildHealthSummary(validated);
  const now = new Date();

  // Supersede the previous current goal (traceability, spec 14.5)
  const current = await db
    .select()
    .from(userGoals)
    .where(eq(userGoals.userId, userId));
  for (const g of current.filter((x) => x.supersededAt == null)) {
    await db.update(userGoals).set({ supersededAt: now }).where(eq(userGoals.id, g.id));
  }

  const [created] = await db
    .insert(userGoals)
    .values({
      id: crypto.randomUUID(),
      userId,
      goalType: input.goalType,
      targetWeightKg: input.targetWeightKg ?? null,
      activityLevel: input.activityLevel,
      sessionsPerWeek: input.sessionsPerWeek,
      estimatedBmr: summary.bmr,
      estimatedTdee: summary.estimatedTdee,
      goalKcal: summary.goalKcal,
      formulaVersion: FORMULA_VERSION,
      effectiveFrom: now,
    })
    .returning();

  // Keep the profile's activity level in sync with the new goal.
  await db
    .update(userProfiles)
    .set({ activityLevel: input.activityLevel, updatedAt: now })
    .where(eq(userProfiles.userId, userId));

  return { ok: true, goal: created, summary };
}
