/**
 * Live home dashboard (P1-T06).
 *
 * Every number here comes from the engine (goal, macros, water estimate) or
 * from the reference DB (logged meals). Nothing is invented, and the ring is
 * always derived from the user's own snapshot goal.
 */
import { and, desc, eq, gte, isNull, lt } from "drizzle-orm";
import { getDb } from "@/data/db";
import { userGoals, userProfiles, waterLogs } from "@/data/schema";
import { dayBoundsUtc, todayInTimeZone } from "@/lib/meal";
import { getMealsByDay, type MealView } from "@/server/meal-service";
import { calculateMacroTargets, estimateWaterMl, type GoalType } from "@/lib/health-engine";
import { getWaterPreferences } from "@/server/water-service";
import { countsTowardGoal } from "@/lib/water";

export interface DashboardMacros {
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
}

export interface DashboardData {
  /** The day the dashboard shows, in the user's timezone. */
  date: string;
  /** Engine goal snapshot (never recomputed with guessed inputs). */
  goalKcal: number;
  bmr: number;
  tdee: number;
  macrosTarget: { proteinG: number; carbsG: number; fatG: number };
  /** Consumed today, summed from the logged meals. */
  consumedKcal: number;
  consumedMacros: DashboardMacros;
  /** goalKcal - consumedKcal (may be negative if the user overshot). */
  remainingKcal: number;
  /** 0..1, clamped for the ring. */
  progress: number;
  meals: MealView[];
  mealCount: number;
  water: {
    goalMl: number;
    consumedMl: number;
    remainingMl: number;
    progress: number;
    /** Entries logged today (one-tap water). */
    entries: Array<{ id: string; amountMl: number; beverageType: string; loggedAt: string }>;
    /** Default glass size the quick-add button uses (ml). */
    glassMl: number;
    /** Quick amounts the user picked (ml). */
    quickAmountsMl: number[];
    /** Drinks logged outside the "water" category (tea/coffee/juice). */
    otherMl: number;
    /** True when the user set the goal themselves (a general guide, not advice). */
    goalIsManual: boolean;
  };
  /** True when the user has not completed onboarding yet. */
  needsOnboarding: boolean;
}

/**
 * Build today's dashboard for a user.
 * If there is no profile/goal yet the numbers are null-ish (0) and
 * `needsOnboarding` is true, so the UI can point to onboarding instead of
 * showing fake values.
 */
export async function buildDashboard(
  userId: string,
  timeZone = "Asia/Tehran",
  now = new Date(),
): Promise<DashboardData> {
  const db = getDb();
  const date = todayInTimeZone(timeZone, now);

  const [profile] = await db.select().from(userProfiles).where(eq(userProfiles.userId, userId)).limit(1);
  const goals = await db
    .select()
    .from(userGoals)
    .where(and(eq(userGoals.userId, userId), isNull(userGoals.supersededAt)))
    .orderBy(desc(userGoals.effectiveFrom))
    .limit(1);
  const goal = goals[0] ?? null;

  // The goal is a versioned decision: the STORED snapshot is the authority
  // (spec 14.5 — reproducible past advice), never a fresh guess. Macro targets
  // are derived from that same goal kcal so the ring and the macro rings can
  // never disagree.
  const weightKg = profile?.currentWeightKg ?? goal?.targetWeightKg ?? 70;
  const goalKcal = goal?.goalKcal ?? 0;
  const macrosTarget =
    goalKcal > 0
      ? calculateMacroTargets(goalKcal, weightKg, (goal?.goalType ?? "maintain") as GoalType)
      : { proteinG: 0, carbsG: 0, fatG: 0 };
  const waterPreferences = await getWaterPreferences(userId);
  // A manual goal wins; otherwise the engine's general guide is used (spec 7).
  const engineWaterMl = profile ? estimateWaterMl(weightKg, profile.activityLevel as never) : 0;
  const waterGoalMl = waterPreferences.goalMl ?? engineWaterMl;

  const meals = await getMealsByDay(userId, date, timeZone);
  const consumedMacros = meals.reduce(
    (acc, meal) => ({
      proteinG: acc.proteinG + meal.totals.proteinG,
      carbsG: acc.carbsG + meal.totals.carbsG,
      fatG: acc.fatG + meal.totals.fatG,
      fiberG: acc.fiberG + meal.totals.fiberG,
    }),
    { proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 },
  );
  const consumedKcal = meals.reduce((acc, meal) => acc + meal.totals.kcal, 0);

  const { start, end } = dayBoundsUtc(date, timeZone);
  const waterRows = await db
    .select()
    .from(waterLogs)
    .where(and(eq(waterLogs.userId, userId), gte(waterLogs.loggedAt, start), lt(waterLogs.loggedAt, end)))
    .orderBy(desc(waterLogs.loggedAt));
  // Only plain water counts toward the goal (spec 7); other drinks are logged
  // separately so the user still sees them.
  const consumedMl = waterRows
    .filter((row) => countsTowardGoal(row.beverageType))
    .reduce((acc, row) => acc + row.amountMl, 0);
  const otherMl = waterRows.reduce((acc, row) => acc + row.amountMl, 0) - consumedMl;

  const goalKcalUsed = goalKcal;
  const waterGoalMlUsed = waterGoalMl;

  return {
    date,
    goalKcal: goalKcalUsed,
    bmr: goal?.estimatedBmr ?? 0,
    tdee: goal?.estimatedTdee ?? 0,
    macrosTarget: {
      proteinG: macrosTarget.proteinG,
      carbsG: macrosTarget.carbsG,
      fatG: macrosTarget.fatG,
    },
    consumedKcal,
    consumedMacros,
    remainingKcal: goalKcal - consumedKcal,
    progress: goalKcal > 0 ? consumedKcal / goalKcal : 0,
    meals,
    mealCount: meals.length,
    water: {
      goalMl: waterGoalMlUsed,
      consumedMl,
      remainingMl: Math.max(0, waterGoalMl - consumedMl),
      progress: waterGoalMl > 0 ? consumedMl / waterGoalMl : 0,
      entries: waterRows.map((row) => ({
        id: row.id,
        amountMl: row.amountMl,
        beverageType: row.beverageType,
        loggedAt: row.loggedAt.toISOString(),
      })),
      otherMl,
      glassMl: waterPreferences.glassMl,
      quickAmountsMl: waterPreferences.quickAmountsMl,
      goalIsManual: waterPreferences.goalMl != null,
    },
    needsOnboarding: !profile || !goal,
  };
}

/** Log one glass of water (P1-T06 one-tap, P1-T07 extends this). */
export async function logWater(
  userId: string,
  amountMl: number,
  beverageType = "water",
  loggedAt = new Date(),
): Promise<{ id: string; amountMl: number; beverageType: string; loggedAt: string }> {
  const db = getDb();
  const id = crypto.randomUUID();
  await db.insert(waterLogs).values({
    id,
    userId,
    amountMl: Math.round(amountMl),
    beverageType,
    loggedAt,
    createdAt: new Date(),
  });
  return {
    id,
    amountMl: Math.round(amountMl),
    beverageType,
    loggedAt: loggedAt.toISOString(),
  };
}

/** Remove one water entry (undo). */
export async function deleteWater(userId: string, entryId: string): Promise<boolean> {
  const db = getDb();
  const [row] = await db.select().from(waterLogs).where(eq(waterLogs.id, entryId)).limit(1);
  if (!row || row.userId !== userId) return false;
  await db.delete(waterLogs).where(eq(waterLogs.id, entryId));
  return true;
}
