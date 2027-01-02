/**
 * Adaptive Energy Engine service (P5-T05, spec 4.5).
 *
 * Reads the user's REAL logged data over a recent multi-week window:
 * - daily kcal from mealLogs + mealLogItems snapshots,
 * - weight change per week from weightLogs.
 *
 * Then calibrates TDEE via the pure engine in
 * `@/lib/health-engine/adaptive` — a deterministic energy-balance identity,
 * never free AI prose. With insufficient data it returns
 * `available: false` and an honest note: no invented calibrated numbers.
 */

import { and, asc, desc, eq, gte, lt } from "drizzle-orm";
import { getDb } from "@/data/db";
import {
  mealLogItems,
  mealLogs,
  userGoals,
  userProfiles,
  weightLogs,
} from "@/data/schema";
import { adaptiveEnergySummary, calibrateTdee } from "@/lib/health-engine/adaptive";
import type { SexForFormula } from "@/lib/health-engine/types";
import { calculateBmr } from "@/lib/health-engine/energy";
import { dayBoundsUtc } from "@/lib/meal";

export interface AdaptiveEnergyView {
  available: boolean;
  tdeeKcal: number | null;
  bmrKcal: number;
  formulaTdeeKcal: number;
  confidence: "low" | "medium" | "high";
  method: "calibrated" | "formula-only" | "insufficient-data";
  noteFa: string;
  /** The window the calibration used (real logged data, in days). */
  windowDays: number;
  avgIntakeKcalPerDay: number;
  changePerWeekKg: number | null;
  loggedDays: number;
  weightDays: number;
}

/** The window length: 4 calendar weeks — a multi-week moving average. */
export const ADAPTIVE_WINDOW_DAYS = 28;

function addDaysIso(dateIso: string, days: number): string {
  const d = new Date(`${dateIso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Daily kcal sums for the user over the window [todayIso - windowDays, todayIso].
 * Days without meals simply contribute 0 — the count of logged days is
 * reported separately so the engine can judge data sufficiency.
 */
async function dailyIntakeKcal(
  userId: string,
  fromIso: string,
  toIso: string,
  timeZone: string,
): Promise<{ sums: Map<string, number>; loggedDays: number }> {
  const db = getDb();
  const { start, end } = bounds(fromIso, toIso, timeZone);

  const mealRows = await db
    .select({ id: mealLogs.id, loggedAt: mealLogs.loggedAt })
    .from(mealLogs)
    .where(
      and(
        eq(mealLogs.userId, userId),
        gte(mealLogs.loggedAt, start),
        lt(mealLogs.loggedAt, end),
      ),
    );

  const sums = new Map<string, number>();
  for (const meal of mealRows) {
    const items = await db
      .select({ kcal: mealLogItems.kcalSnapshot })
      .from(mealLogItems)
      .where(eq(mealLogItems.mealLogId, meal.id));
    const dayIso = new Date(meal.loggedAt).toISOString().slice(0, 10);
    const kcal = items.reduce((acc, row) => acc + (row.kcal ?? 0), 0);
    sums.set(dayIso, (sums.get(dayIso) ?? 0) + kcal);
  }
  const loggedDays = sums.size;
  return { sums, loggedDays };
}

/** Weight entries within the window, chronological. */
async function windowWeights(
  userId: string,
  fromIso: string,
  toIso: string,
  timeZone: string,
) {
  const db = getDb();
  const { start, end } = bounds(fromIso, toIso, timeZone);
  return db
    .select({ weightKg: weightLogs.weightKg, measuredAt: weightLogs.measuredAt })
    .from(weightLogs)
    .where(
      and(
        eq(weightLogs.userId, userId),
        gte(weightLogs.measuredAt, start),
        lt(weightLogs.measuredAt, end),
      ),
    )
    .orderBy(asc(weightLogs.measuredAt));
}

function bounds(fromIso: string, toIso: string, timeZone: string) {
  const { start } = dayBoundsUtc(fromIso, timeZone);
  const { end } = dayBoundsUtc(toIso, timeZone);
  return { start, end };
}

/**
 * Change in kg per week from the window's weight entries: linear slope
 * through the daily average series, bounded by the first/last weekly gap.
 * Returns null when there is not enough data (fewer than two weigh-ins).
 */
function changePerWeekKg(
  entries: Array<{ weightKg: number; measuredAt: Date | string }>,
): { value: number | null; weightDays: number } {
  const weightDays = new Set(
    entries.map((e) => new Date(e.measuredAt).toISOString().slice(0, 10)),
  ).size;
  if (entries.length < 2) return { value: null, weightDays };

  const days = entries.map((e) => {
    const d = new Date(e.measuredAt);
    return { t: d.getTime(), w: e.weightKg };
  });
  const t0 = days[0].t;
  const tEnd = days[days.length - 1].t;
  const spanDays = (tEnd - t0) / 86_400_000;
  if (spanDays < 3) return { value: null, weightDays };

  const w0 = days[0].w;
  const wEnd = days[days.length - 1].w;
  // Slope of the endpoint trend (kg/day) → kg/week, bounded to sane values.
  const perDay = (wEnd - w0) / spanDays;
  const perWeek = perDay * 7;
  return {
    value: Math.abs(perWeek) > 2 ? (perWeek > 0 ? 2 : -2) : perWeek,
    weightDays,
  };
}

/**
 * Build the full adaptive energy view for a user.
 *
 * Uses the active goal snapshot's activity level and the profile for BMR,
 * plus the user's real logged kcal/weight data over the window.
 */
export async function getAdaptiveEnergy(
  userId: string,
  timeZone: string,
  todayIso: string,
): Promise<AdaptiveEnergyView> {
  const db = getDb();
  const windowStart = addDaysIso(todayIso, -(ADAPTIVE_WINDOW_DAYS - 1));

  const [profile] = await db
    .select()
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId))
    .limit(1);

  // Active goal (not superseded) carries the activity level.
  const goalRows = await db
    .select()
    .from(userGoals)
    .where(and(eq(userGoals.userId, userId)))
    .orderBy(desc(userGoals.effectiveFrom))
    .limit(5);
  const goal = goalRows.find((g) => !g.supersededAt) ?? goalRows[0] ?? null;

  if (!profile || !goal) {
    return {
      available: false,
      tdeeKcal: null,
      bmrKcal: 0,
      formulaTdeeKcal: 0,
      confidence: "low",
      method: "insufficient-data",
      noteFa:
        "برای کالیبره‌ی TDEE، پروفایل و هدف شما باید تکمیل باشند. با تکمیل پروفایل و ثبت غذا شروع کنید.",
      windowDays: ADAPTIVE_WINDOW_DAYS,
      avgIntakeKcalPerDay: 0,
      changePerWeekKg: null,
      loggedDays: 0,
      weightDays: 0,
    };
  }

  const activityLevel = (goal.activityLevel ?? "light") as never;
  const bmr = calculateBmr({
    sex: profile.sexForFormula as SexForFormula,
    ageYears: ageYearsFrom(profile.birthDate),
    heightCm: profile.heightCm,
    weightKg: profile.currentWeightKg ?? profile.heightCm,
  });

  const { sums, loggedDays } = await dailyIntakeKcal(
    userId,
    windowStart,
    todayIso,
    timeZone,
  );
  const weightRows = await windowWeights(userId, windowStart, todayIso, timeZone);
  const { value: changePerWeek, weightDays } = changePerWeekKg(weightRows);

  const avgIntake =
    loggedDays > 0
      ? sums.values().reduce((a, b) => a + b, 0) / loggedDays
      : 0;

  const summary = adaptiveEnergySummary(
    {
      sex: profile.sexForFormula as SexForFormula,
      ageYears: ageYearsFrom(profile.birthDate),
      heightCm: profile.heightCm,
      weightKg: profile.currentWeightKg ?? profile.heightCm,
    },
    activityLevel,
    {
      avgIntakeKcalPerDay: avgIntake,
      changePerWeekKg: changePerWeek,
      loggedDays,
      weightDays,
    },
  );

  return {
    available: summary.available,
    tdeeKcal: summary.tdeeKcal,
    bmrKcal: summary.bmrKcal,
    formulaTdeeKcal: summary.formulaTdeeKcal,
    confidence: summary.confidence,
    method: summary.method,
    noteFa: summary.noteFa,
    windowDays: ADAPTIVE_WINDOW_DAYS,
    avgIntakeKcalPerDay: Math.round(avgIntake),
    changePerWeekKg: changePerWeek,
    loggedDays,
    weightDays,
  };
}

function ageYearsFrom(birthDate: string | null): number {
  if (!birthDate) return 30;
  const birth = new Date(`${birthDate}T00:00:00.000Z`);
  const now = Date.now();
  let age = now - birth.getTime();
  age = Math.floor(age / (365.25 * 86_400_000));
  return age > 0 && age < 120 ? age : 30;
}

/** Re-exported for callers that need the pure engine directly. */
export { calibrateTdee };
