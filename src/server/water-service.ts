/**
 * Water service (P1-T07).
 *
 * - The goal is a general adjustable guide (spec 7): the engine estimate is
 *   the default, the user can override it, and the UI must show the
 *   disclaimer either way.
 * - Only plain water counts toward the goal; tea/coffee/juice are logged
 *   separately (spec 7: "ثبت نوشیدنی‌های دیگر در دسته جدا").
 * - The reminder is IN-APP in the MVP (no push/background worker).
 */
import { and, desc, eq, gte, lt } from "drizzle-orm";
import { getDb } from "@/data/db";
import { userProfiles, userWaterPreferences, waterLogs } from "@/data/schema";
import { dayBoundsUtc, todayInTimeZone } from "@/lib/meal";
import { estimateWaterMl } from "@/lib/health-engine";
import {
  countsTowardGoal,
  defaultWaterPreferences,
  validateWaterPreferences,
  type WaterPreferences,
  type WaterPreferencesInput,
} from "@/lib/water";

export interface WaterDay {
  date: string;
  totalMl: number;
  /** Only plain water — this is what the goal is measured against. */
  waterMl: number;
  otherMl: number;
  goalMl: number;
  progress: number;
  entryCount: number;
}

export interface WaterOverview {
  date: string;
  goalMl: number;
  /** True when the user set the goal themselves (the guide is then manual). */
  goalIsManual: boolean;
  /** The engine estimate shown as a reference next to a manual goal. */
  engineEstimateMl: number;
  glassMl: number;
  quickAmountsMl: number[];
  consumedMl: number;
  remainingMl: number;
  progress: number;
  entries: Array<{ id: string; amountMl: number; beverageType: string; loggedAt: string }>;
  preferences: WaterPreferences;
  reminder: { enabled: boolean; startHour: number; endHour: number; intervalMinutes: number };
  week: WaterDay[];
}

/** Load the user's water preferences (defaults when never set). */
export async function getWaterPreferences(userId: string): Promise<WaterPreferences> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(userWaterPreferences)
    .where(eq(userWaterPreferences.userId, userId))
    .limit(1);
  if (!row) return defaultWaterPreferences();
  let quick: number[] = [];
  if (row.quickAmountsJson) {
    try {
      const parsed = JSON.parse(row.quickAmountsJson);
      if (Array.isArray(parsed)) quick = parsed.filter((n) => typeof n === "number");
    } catch {
      quick = [];
    }
  }
  const defaults = defaultWaterPreferences();
  return {
    goalMl: row.goalMl,
    glassMl: row.glassMl,
    quickAmountsMl: quick.length > 0 ? quick : defaults.quickAmountsMl,
    reminderEnabled: row.reminderEnabled,
    reminderStartHour: row.reminderStartHour,
    reminderEndHour: row.reminderEndHour,
    reminderIntervalMinutes: row.reminderIntervalMinutes,
  };
}

/** Persist the user's water preferences (goal, glass, quick amounts, reminder). */
export async function setWaterPreferences(
  userId: string,
  input: WaterPreferencesInput,
): Promise<{ ok: true; preferences: WaterPreferences } | { ok: false; issues: Array<{ path: string; messageFa: string }> }> {
  // Partial updates must not wipe the fields the caller did not mention
  // (e.g. toggling the reminder must not reset the manual goal), so the
  // current stored preferences are the base and the input only overrides
  // the keys it actually provides.
  const current = await getWaterPreferences(userId);
  const merged: WaterPreferencesInput = { ...current };
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined) (merged as Record<string, unknown>)[key] = value;
  }
  // `goalMl: null` is meaningful (go back to the engine estimate), so it is
  // applied explicitly rather than being treated as "not provided".
  if (input.goalMl === null) merged.goalMl = null;

  const validation = validateWaterPreferences(merged);
  if (!validation.valid || !validation.preferences) {
    return { ok: false, issues: validation.issues };
  }
  const prefs = validation.preferences;
  const db = getDb();
  const now = new Date();
  const values = {
    userId,
    goalMl: prefs.goalMl,
    glassMl: prefs.glassMl,
    quickAmountsJson: JSON.stringify(prefs.quickAmountsMl),
    reminderEnabled: prefs.reminderEnabled,
    reminderStartHour: prefs.reminderStartHour,
    reminderEndHour: prefs.reminderEndHour,
    reminderIntervalMinutes: prefs.reminderIntervalMinutes,
    updatedAt: now,
  };
  const existing = await db
    .select()
    .from(userWaterPreferences)
    .where(eq(userWaterPreferences.userId, userId))
    .limit(1);
  if (existing.length > 0) {
    await db.update(userWaterPreferences).set(values).where(eq(userWaterPreferences.userId, userId));
  } else {
    await db.insert(userWaterPreferences).values({ id: crypto.randomUUID(), ...values, createdAt: now });
  }
  return { ok: true, preferences: prefs };
}

/** The engine's general water estimate for this user (spec 7 guide). */
export async function getEngineWaterEstimate(userId: string): Promise<number> {
  const db = getDb();
  const [profile] = await db.select().from(userProfiles).where(eq(userProfiles.userId, userId)).limit(1);
  if (!profile || !profile.currentWeightKg) return 0;
  return estimateWaterMl(profile.currentWeightKg, profile.activityLevel as never);
}

/** The effective goal: the user's manual goal, else the engine estimate. */
export async function getEffectiveGoalMl(userId: string): Promise<{ goalMl: number; manual: boolean }> {
  const prefs = await getWaterPreferences(userId);
  if (prefs.goalMl != null) return { goalMl: prefs.goalMl, manual: true };
  const estimate = await getEngineWaterEstimate(userId);
  return { goalMl: estimate, manual: false };
}

/**
 * Today's water card plus a simple seven-day history.
 * The week always ends on today (spec: "تاریخچه روزانه/هفتگی").
 */
export async function getWaterOverview(
  userId: string,
  timeZone = "Asia/Tehran",
  now = new Date(),
): Promise<WaterOverview> {
  const db = getDb();
  const preferences = await getWaterPreferences(userId);
  const engineEstimateMl = await getEngineWaterEstimate(userId);
  const goalMl = preferences.goalMl ?? engineEstimateMl;
  const today = todayInTimeZone(timeZone, now);

  const { start, end } = dayBoundsUtc(today, timeZone);
  const todayRows = await db
    .select()
    .from(waterLogs)
    .where(and(eq(waterLogs.userId, userId), gte(waterLogs.loggedAt, start), lt(waterLogs.loggedAt, end)))
    .orderBy(desc(waterLogs.loggedAt));

  const week: WaterDay[] = [];
  for (let i = 6; i >= 0; i -= 1) {
    const dayStart = new Date(start.getTime() - i * 24 * 3600 * 1000);
    const dayEnd = new Date(dayStart.getTime() + 24 * 3600 * 1000);
    const rows = await db
      .select()
      .from(waterLogs)
      .where(
        and(
          eq(waterLogs.userId, userId),
          gte(waterLogs.loggedAt, dayStart),
          lt(waterLogs.loggedAt, dayEnd),
        ),
      );
    const totalMl = rows.reduce((acc, r) => acc + r.amountMl, 0);
    const waterMl = rows
      .filter((r) => countsTowardGoal(r.beverageType))
      .reduce((acc, r) => acc + r.amountMl, 0);
    week.push({
      date: todayInTimeZone(timeZone, dayStart),
      totalMl,
      waterMl,
      otherMl: totalMl - waterMl,
      goalMl,
      progress: goalMl > 0 ? waterMl / goalMl : 0,
      entryCount: rows.length,
    });
  }

  const waterMl = todayRows
    .filter((r) => countsTowardGoal(r.beverageType))
    .reduce((acc, r) => acc + r.amountMl, 0);
  const totalMl = todayRows.reduce((acc, r) => acc + r.amountMl, 0);

  return {
    date: today,
    goalMl,
    goalIsManual: preferences.goalMl != null,
    engineEstimateMl,
    glassMl: preferences.glassMl,
    quickAmountsMl: preferences.quickAmountsMl,
    consumedMl: waterMl,
    remainingMl: Math.max(0, goalMl - waterMl),
    progress: goalMl > 0 ? waterMl / goalMl : 0,
    entries: todayRows.map((row) => ({
      id: row.id,
      amountMl: row.amountMl,
      beverageType: row.beverageType,
      loggedAt: row.loggedAt.toISOString(),
    })),
    preferences,
    reminder: {
      enabled: preferences.reminderEnabled,
      startHour: preferences.reminderStartHour,
      endHour: preferences.reminderEndHour,
      intervalMinutes: preferences.reminderIntervalMinutes,
    },
    week,
  };
}
