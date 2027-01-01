/**
 * Weight and body-measurement service (P1-T08).
 *
 * - BMI is a SCREENING tool and never appears alone: the payload always
 *   carries the weight trend and the waist measurement next to it
 *   (spec 4.2), plus the engine's own note.
 * - With insufficient data the result says so instead of showing a trend.
 */
import { and, desc, eq, gte, isNull, lte } from "drizzle-orm";
import { getDb } from "@/data/db";
import { bodyMeasurements, userGoals, userProfiles, weightLogs } from "@/data/schema";
import { ageInYearsAt } from "@/lib/jalali";
import { calculateBmi, waistToHeightRatio } from "@/lib/health-engine";
import {
  buildWeightGoalLine,
  computeWeightTrend,
  validateWeight,
  type WeightGoalLine,
  type WeightPoint,
  type WeightTrend,
} from "@/lib/weight";

export interface WeightEntryView {
  id: string;
  weightKg: number;
  measuredAt: string;
  source: string;
}

export interface BodyMeasurementView {
  id: string;
  measuredAt: string;
  waistCm: number | null;
  hipCm: number | null;
  neckCm: number | null;
  chestCm: number | null;
  armCm: number | null;
  thighCm: number | null;
  calfCm: number | null;
  bodyFatPercent: number | null;
  notes: string | null;
}

export interface WeightReport {
  entries: WeightEntryView[];
  points: WeightPoint[];
  trend: WeightTrend;
  current: {
    weightKg: number | null;
    bmi: number | null;
    bmiCategory: string | null;
    bmiNote: string;
    /** True when the BMI category does not apply (under 18). */
    bmiAdultApplicable: boolean;
    waistCm: number | null;
    waistToHeightRatio: number | null;
    goalWeightKg: number | null;
  };
  /** The latest body measurements (waist, hip, …). */
  measurements: BodyMeasurementView | null;
  /** Persian guidance about consistent weigh-in conditions. */
  guidanceFa: string[];
  /** The weight-goal trajectory line (P4-T12): anchor + motivating goal. */
  goalLine: WeightGoalLine | null;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Log one weigh-in. */
export async function logWeight(
  userId: string,
  weightKg: unknown,
  measuredAt = new Date(),
  source = "manual",
): Promise<
  | { ok: true; entry: WeightEntryView }
  | { ok: false; code: string; messageFa: string }
> {
  const validation = validateWeight(weightKg);
  if (!validation.valid) {
    return { ok: false, code: "VALIDATION_ERROR", messageFa: validation.messageFa! };
  }
  const db = getDb();
  const id = crypto.randomUUID();
  await db.insert(weightLogs).values({
    id,
    userId,
    weightKg: validation.value,
    measuredAt,
    source,
  });
  // The profile's current weight follows the newest weigh-in so the engine
  // numbers on the dashboard stay consistent with what the user sees.
  await db
    .update(userProfiles)
    .set({ currentWeightKg: validation.value, updatedAt: new Date() })
    .where(eq(userProfiles.userId, userId));

  return {
    ok: true,
    entry: { id, weightKg: validation.value, measuredAt: measuredAt.toISOString(), source },
  };
}

/** All weigh-ins of the user, newest first. */
export async function listWeights(
  userId: string,
  options: { from?: Date; to?: Date } = {},
): Promise<WeightEntryView[]> {
  const db = getDb();
  const conditions = [eq(weightLogs.userId, userId)];
  if (options.from) conditions.push(gte(weightLogs.measuredAt, options.from));
  if (options.to) conditions.push(lte(weightLogs.measuredAt, options.to));
  const rows = await db
    .select()
    .from(weightLogs)
    .where(and(...conditions))
    .orderBy(desc(weightLogs.measuredAt));
  return rows.map((row) => ({
    id: row.id,
    weightKg: row.weightKg,
    measuredAt: row.measuredAt.toISOString(),
    source: row.source,
  }));
}

/** The latest body measurement of the user. */
export async function latestMeasurement(userId: string): Promise<BodyMeasurementView | null> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(bodyMeasurements)
    .where(eq(bodyMeasurements.userId, userId))
    .orderBy(desc(bodyMeasurements.measuredAt))
    .limit(1);
  if (!row) return null;
  return {
    id: row.id,
    measuredAt: row.measuredAt.toISOString(),
    waistCm: row.waistCm,
    hipCm: row.hipCm,
    neckCm: row.neckCm,
    chestCm: row.chestCm,
    armCm: row.armCm,
    thighCm: row.thighCm,
    calfCm: row.calfCm,
    bodyFatPercent: row.bodyFatPercent,
    notes: row.notes,
  };
}

/** Record a body measurement (waist, hip, …). */
export async function logMeasurement(
  userId: string,
  input: {
    measuredAt?: Date;
    waistCm?: number | null;
    hipCm?: number | null;
    neckCm?: number | null;
    chestCm?: number | null;
    armCm?: number | null;
    thighCm?: number | null;
    calfCm?: number | null;
    bodyFatPercent?: number | null;
    notes?: string | null;
  },
): Promise<
  | { ok: true; measurement: BodyMeasurementView }
  | { ok: false; code: string; messageFa: string }
> {
  const db = getDb();
  for (const [key, value] of Object.entries({
    waistCm: input.waistCm,
    hipCm: input.hipCm,
    neckCm: input.neckCm,
    chestCm: input.chestCm,
    armCm: input.armCm,
    thighCm: input.thighCm,
    calfCm: input.calfCm,
  })) {
    if (value == null) continue;
    if (!Number.isFinite(value) || value <= 0 || value > 300) {
      return {
        ok: false,
        code: "VALIDATION_ERROR",
        messageFa: `مقدار «${key}» معتبر نیست (باید بین ۱ تا ۳۰۰ سانتی‌متر باشد).`,
      };
    }
  }
  if (input.bodyFatPercent != null && (input.bodyFatPercent < 1 || input.bodyFatPercent > 70)) {
    return {
      ok: false,
      code: "VALIDATION_ERROR",
      messageFa: "درصد چربی باید بین ۱ تا ۷۰ باشد.",
    };
  }
  const id = crypto.randomUUID();
  const measuredAt = input.measuredAt ?? new Date();
  await db.insert(bodyMeasurements).values({
    id,
    userId,
    measuredAt,
    waistCm: input.waistCm ?? null,
    hipCm: input.hipCm ?? null,
    neckCm: input.neckCm ?? null,
    chestCm: input.chestCm ?? null,
    armCm: input.armCm ?? null,
    thighCm: input.thighCm ?? null,
    calfCm: input.calfCm ?? null,
    bodyFatPercent: input.bodyFatPercent ?? null,
    notes: input.notes ?? null,
  });
  return {
    ok: true,
    measurement: {
      id,
      measuredAt: measuredAt.toISOString(),
      waistCm: input.waistCm ?? null,
      hipCm: input.hipCm ?? null,
      neckCm: input.neckCm ?? null,
      chestCm: input.chestCm ?? null,
      armCm: input.armCm ?? null,
      thighCm: input.thighCm ?? null,
      calfCm: input.calfCm ?? null,
      bodyFatPercent: input.bodyFatPercent ?? null,
      notes: input.notes ?? null,
    },
  };
}

/**
 * The full weight report: entries, the moving-average trend, and the body
 * numbers — always together, never BMI on its own.
 */
export async function getWeightReport(
  userId: string,
  options: { from?: Date; to?: Date } = {},
): Promise<WeightReport> {
  const db = getDb();
  const entries = await listWeights(userId, options);
  const { points, trend } = computeWeightTrend(
    entries.map((e) => ({ measuredAt: e.measuredAt, weightKg: e.weightKg })),
  );

  const [profile] = await db.select().from(userProfiles).where(eq(userProfiles.userId, userId)).limit(1);
  const goals = await db
    .select()
    .from(userGoals)
    .where(and(eq(userGoals.userId, userId), isNull(userGoals.supersededAt)))
    .orderBy(desc(userGoals.effectiveFrom))
    .limit(1);
  const goal = goals[0] ?? null;

  // P4-T12 — the goal line: anchor (خط منبری) + motivating trajectory (هدف محرک).
  // The anchor is the weight at the moment the goal became effective: the
  // earliest weigh-in on/after effectiveFrom, else the earliest weigh-in,
  // else the profile's current weight. Never invented.
  let goalLine: WeightGoalLine | null = null;
  if (goal) {
    const chronological = [...entries].reverse();
    const effectiveTime = goal.effectiveFrom.getTime();
    const anchorEntry =
      chronological.find((e) => new Date(e.measuredAt).getTime() >= effectiveTime) ??
      chronological[0];
    const anchorDate = (anchorEntry?.measuredAt ?? goal.effectiveFrom.toISOString()).slice(0, 10);
    const anchorWeightKg = anchorEntry?.weightKg ?? profile?.currentWeightKg ?? null;
    goalLine = buildWeightGoalLine({
      anchorWeightKg,
      anchorDate,
      targetWeightKg: goal.targetWeightKg,
      goalType: goal.goalType,
    });
  }

  const measurements = await latestMeasurement(userId);
  const currentWeightKg = entries.length > 0 ? entries[0].weightKg : (profile?.currentWeightKg ?? null);

  let bmi: number | null = null;
  let bmiCategory: string | null = null;
  let bmiNote = "برای محاسبه BMI، قد در پروفایل لازم است.";
  let bmiAdultApplicable = true;
  if (profile && currentWeightKg) {
    const ageYears = ageInYearsAt(profile.birthDate);
    const result = calculateBmi(currentWeightKg, profile.heightCm, ageYears);
    bmi = round1(result.bmi);
    bmiCategory = result.category;
    bmiNote = result.note;
    bmiAdultApplicable = result.isAdultApplicable;
  }

  const waistCm = measurements?.waistCm ?? profile?.waistCm ?? null;
  const ratio =
    waistCm && profile ? round1(waistToHeightRatio(waistCm, profile.heightCm) * 100) / 100 : null;

  const { WEIGH_IN_GUIDANCE_FA } = await import("@/lib/weight");

  return {
    entries,
    points,
    trend,
    current: {
      weightKg: currentWeightKg,
      bmi,
      bmiCategory,
      bmiNote,
      bmiAdultApplicable,
      waistCm,
      waistToHeightRatio: ratio,
      goalWeightKg: goal?.targetWeightKg ?? null,
    },
    measurements,
    guidanceFa: WEIGH_IN_GUIDANCE_FA,
    goalLine,
  };
}
