/**
 * Reports service (P5-T02): daily, weekly and monthly summaries plus the
 * weekly Smart Coach text.
 *
 * Every number comes from the user's own logged data (meals, water,
 * workouts, weight, habits) — nothing is estimated or invented. The Smart
 * Coach text is a DETERMINISTIC template built from the computed numbers
 * (never free AI prose), so the report cannot drift from the data.
 */
import { and, asc, desc, eq, gte, lte, lt } from "drizzle-orm";
import { getDb } from "@/data/db";
import {
  habits as habitsTable,
  habitCompletions,
  mealLogItems,
  mealLogs,
  userGoals,
  userProfiles,
  waterLogs,
  weightLogs,
  workoutSessions,
} from "@/data/schema";
import { dayBoundsUtc } from "@/lib/meal";
import { isValidIsoDate, jalaliWeekStartIso } from "@/lib/meal-plan";
import { getMealsByDay } from "@/server/meal-service";
import { getWaterPreferences } from "@/server/water-service";
import { countsTowardGoal } from "@/lib/water";
import { estimateWaterMl } from "@/lib/health-engine";

export interface ReportMacros {
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
}

export interface DailyReport {
  period: "daily";
  date: string;
  kcal: number;
  macros: ReportMacros;
  water: { consumedMl: number; goalMl: number };
  mealCount: number;
  workouts: { sessions: number; minutes: number };
  weight: { entries: number };
  habits: { done: number; total: number };
}

export interface WeeklyReport {
  period: "weekly";
  weekStart: string;
  weekEnd: string;
  days: number;
  kcal: number;
  avgKcalPerDay: number;
  goalKcal: number;
  macros: ReportMacros;
  water: { consumedMl: number; goalMl: number };
  workouts: { sessions: number; minutes: number };
  weight: {
    entries: number;
    firstWeightKg: number | null;
    lastWeightKg: number | null;
    /** last minus first (a trend hint, never a promise). */
    changeKg: number | null;
  };
  habits: { completions: number; scheduledDays: number; rate: number | null };
  smartCoach: SmartCoachWeekly;
}

export interface MonthlyReport {
  period: "monthly";
  monthStart: string;
  monthEnd: string;
  days: number;
  kcal: number;
  avgKcalPerDay: number;
  goalKcal: number;
  macros: ReportMacros;
  water: { consumedMl: number; goalMl: number };
  workouts: { sessions: number; minutes: number };
  weight: {
    entries: number;
    firstWeightKg: number | null;
    lastWeightKg: number | null;
    changeKg: number | null;
  };
}

export interface SmartCoachWeekly {
  titleFa: string;
  sectionsFa: string[];
  noteFa: string;
}

const round1 = (value: number) => Math.round(value * 10) / 10;
const round0 = (value: number) => Math.round(value);

function addDays(isoDate: string, days: number): string {
  const t = Date.parse(`${isoDate}T00:00:00.000Z`) + days * 24 * 3600 * 1000;
  return new Date(t).toISOString().slice(0, 10);
}

/** ISO date of the first day of the month containing `isoDate`. */
function monthStartOf(isoDate: string): string {
  return isoDate.slice(0, 8) + "01";
}

/** Number of days in the month containing `isoDate`. */
function monthDays(isoDate: string): number {
  const start = monthStartOf(isoDate);
  const next = new Date(
    Date.parse(`${start}T00:00:00.000Z`) + 32 * 24 * 3600 * 1000,
  )
    .toISOString()
    .slice(0, 8);
  return (
    new Date(Date.parse(`${next}01T00:00:00.000Z`)).getTime() -
    Date.parse(`${start}T00:00:00.000Z`)
  ) /
    (24 * 3600 * 1000);
}

interface RangeBounds {
  start: Date;
  end: Date;
}

/** UTC ms bounds covering [fromIso 00:00, toIso 23:59:59.999] in the user's tz. */
function rangeBounds(fromIso: string, toIso: string, timeZone: string): RangeBounds {
  const first = dayBoundsUtc(fromIso, timeZone);
  const last = dayBoundsUtc(toIso, timeZone);
  return { start: first.start, end: last.end };
}

interface RangeAggregates {
  kcal: number;
  macros: ReportMacros;
  waterMl: number;
  workouts: { sessions: number; minutes: number };
  weight: {
    entries: number;
    firstWeightKg: number | null;
    lastWeightKg: number | null;
  };
  habitCompletions: number;
  scheduledDays: number;
}

function emptyAggregates(): RangeAggregates {
  return {
    kcal: 0,
    macros: { proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 },
    waterMl: 0,
    workouts: { sessions: 0, minutes: 0 },
    weight: { entries: 0, firstWeightKg: null, lastWeightKg: null },
    habitCompletions: 0,
    scheduledDays: 0,
  };
}

/**
 * Aggregate the user's logged data over a date range. Every value is a
 * sum/count of real rows — nothing is estimated.
 */
async function aggregateRange(
  userId: string,
  fromIso: string,
  toIso: string,
  timeZone: string,
): Promise<RangeAggregates> {
  const db = getDb();
  const { start, end } = rangeBounds(fromIso, toIso, timeZone);
  const aggregates = emptyAggregates();

  // Meals: sum the per-item nutrition snapshots of every meal in range.
  // Per-meal item loading keeps ownership and ordering honest; ranges are
  // small (a week or a month), so this stays cheap and correct.
  const mealLogsRows = await db
    .select({ id: mealLogs.id })
    .from(mealLogs)
    .where(and(eq(mealLogs.userId, userId), gte(mealLogs.loggedAt, start), lt(mealLogs.loggedAt, end)));
  for (const mealRow of mealLogsRows) {
    const rows = await db
      .select({
        kcalSnapshot: mealLogItems.kcalSnapshot,
        proteinGSnapshot: mealLogItems.proteinGSnapshot,
        carbsGSnapshot: mealLogItems.carbsGSnapshot,
        fatGSnapshot: mealLogItems.fatGSnapshot,
        fiberGSnapshot: mealLogItems.fiberGSnapshot,
      })
      .from(mealLogItems)
      .where(eq(mealLogItems.mealLogId, mealRow.id));
    for (const row of rows) {
      aggregates.kcal += row.kcalSnapshot;
      aggregates.macros.proteinG += row.proteinGSnapshot;
      aggregates.macros.carbsG += row.carbsGSnapshot;
      aggregates.macros.fatG += row.fatGSnapshot;
      aggregates.macros.fiberG += row.fiberGSnapshot;
    }
  }

  // Water: only drinks that count toward the water goal.
  const waterRows = await db
    .select({ amountMl: waterLogs.amountMl, beverageType: waterLogs.beverageType })
    .from(waterLogs)
    .where(and(eq(waterLogs.userId, userId), gte(waterLogs.loggedAt, start), lt(waterLogs.loggedAt, end)));
  for (const row of waterRows) {
    if (countsTowardGoal(row.beverageType)) aggregates.waterMl += row.amountMl;
  }

  // Workouts: sessions that started inside the range; minutes only for
  // completed sessions with an end time.
  const workoutRows = await db
    .select({ startedAt: workoutSessions.startedAt, endedAt: workoutSessions.endedAt, completed: workoutSessions.completed })
    .from(workoutSessions)
    .where(and(eq(workoutSessions.userId, userId), gte(workoutSessions.startedAt, start), lt(workoutSessions.startedAt, end)));
  for (const row of workoutRows) {
    aggregates.workouts.sessions += 1;
    if (row.completed && row.endedAt) {
      aggregates.workouts.minutes += Math.max(0, (row.endedAt.getTime() - row.startedAt.getTime()) / 60000);
    }
  }

  // Weight: entries in range, first and last.
  const weightRows = await db
    .select({ weightKg: weightLogs.weightKg })
    .from(weightLogs)
    .where(and(eq(weightLogs.userId, userId), gte(weightLogs.measuredAt, start), lt(weightLogs.measuredAt, end)))
    .orderBy(asc(weightLogs.measuredAt));
  aggregates.weight.entries = weightRows.length;
  if (weightRows.length > 0) {
    aggregates.weight.firstWeightKg = weightRows[0].weightKg;
    aggregates.weight.lastWeightKg = weightRows[weightRows.length - 1].weightKg;
  }

  // Habits: completions inside the range and scheduled (habit, day) pairs.
  const completions = await db
    .select({ habitId: habitCompletions.habitId, completedDate: habitCompletions.completedDate })
    .from(habitCompletions)
    .where(
      and(
        eq(habitCompletions.userId, userId),
        gte(habitCompletions.completedDate, fromIso),
        lte(habitCompletions.completedDate, toIso),
      ),
    );
  aggregates.habitCompletions = completions.length;
  const habitRows = await db
    .select({ id: habitsTable.id, scheduleJson: habitsTable.scheduleJson })
    .from(habitsTable)
    .where(and(eq(habitsTable.userId, userId), eq(habitsTable.active, true)));
  for (const habit of habitRows) {
    try {
      const schedule: number[] = JSON.parse(habit.scheduleJson);
      for (let day = 0; day <= daysBetween(fromIso, toIso); day += 1) {
        const iso = addDays(fromIso, day);
        const weekday = new Date(`${iso}T00:00:00Z`).getUTCDay();
        if (schedule.includes((weekday + 1) % 7)) {
          aggregates.scheduledDays += 1;
        }
      }
    } catch {
      // corrupt schedule — counted nowhere
    }
  }

  return aggregates;
}

function daysBetween(fromIso: string, toIso: string): number {
  return Math.round(
    (Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) /
      (24 * 3600 * 1000),
  );
}

/** The active goal's kcal snapshot (the stored authority, never recomputed). */
async function getGoalKcal(userId: string): Promise<number> {
  const db = getDb();
  const rows = await db
    .select({ goalKcal: userGoals.goalKcal })
    .from(userGoals)
    .where(eq(userGoals.userId, userId))
    .orderBy(desc(userGoals.effectiveFrom))
    .limit(1);
  return rows[0]?.goalKcal ?? 0;
}

/** The user's water goal (manual setting or the engine estimate). */
async function getWaterGoalMl(userId: string): Promise<number> {
  const db = getDb();
  const [profile] = await db.select().from(userProfiles).where(eq(userProfiles.userId, userId)).limit(1);
  const preferences = await getWaterPreferences(userId);
  if (preferences.goalMl) return preferences.goalMl;
  const weightKg = profile?.currentWeightKg ?? 70;
  return estimateWaterMl(weightKg, (profile?.activityLevel ?? "light") as never);
}

/**
 * Habits done on ONE specific calendar day (not "today"): active habits
 * scheduled for that day that have a completion row for it.
 */
async function habitsDoneOn(
  userId: string,
  dateIso: string,
  timeZone: string,
): Promise<{ done: number; total: number }> {
  const db = getDb();
  // A completion belongs to a calendar day via its completedDate string
  // (not its createdAt, which records when the row was written).
  const completions = await db
    .select({ habitId: habitCompletions.habitId, completedDate: habitCompletions.completedDate })
    .from(habitCompletions)
    .where(eq(habitCompletions.userId, userId));
  const doneHabitIds = new Set(
    completions.filter((c) => c.completedDate === dateIso).map((c) => c.habitId),
  );
  const habitRows = await db
    .select({ id: habitsTable.id, scheduleJson: habitsTable.scheduleJson })
    .from(habitsTable)
    .where(and(eq(habitsTable.userId, userId), eq(habitsTable.active, true)));
  const done = habitRows.filter((habit) => {
    try {
      const schedule: number[] = JSON.parse(habit.scheduleJson);
      const weekday = new Date(`${dateIso}T00:00:00Z`).getUTCDay();
      return schedule.includes((weekday + 1) % 7);
    } catch {
      return false;
    }
  }).filter((habit) => doneHabitIds.has(habit.id)).length;
  return { done, total: habitRows.length };
}

/** Daily report for one calendar day. */
export async function getDailyReport(
  userId: string,
  dateIso: string,
  timeZone = "Asia/Tehran",
): Promise<DailyReport | null> {
  if (!isValidIsoDate(dateIso)) return null;
  const [meals, aggregates, waterGoalMl, habits] = await Promise.all([
    getMealsByDay(userId, dateIso, timeZone),
    aggregateRange(userId, dateIso, dateIso, timeZone),
    getWaterGoalMl(userId),
    habitsDoneOn(userId, dateIso, timeZone),
  ]);
  return {
    period: "daily",
    date: dateIso,
    kcal: round0(aggregates.kcal),
    macros: roundMacros(aggregates.macros),
    water: { consumedMl: aggregates.waterMl, goalMl: waterGoalMl },
    mealCount: meals.length,
    workouts: { sessions: aggregates.workouts.sessions, minutes: round0(aggregates.workouts.minutes) },
    weight: { entries: aggregates.weight.entries },
    habits,
  };
}

function roundMacros(macros: ReportMacros): ReportMacros {
  return {
    proteinG: round0(macros.proteinG),
    carbsG: round0(macros.carbsG),
    fatG: round0(macros.fatG),
    fiberG: round0(macros.fiberG),
  };
}

/**
 * Weekly report for the 7-day window (Saturday-start, the Iranian week)
 * that contains `dateIso`, plus the deterministic Smart Coach text.
 */
export async function getWeeklyReport(
  userId: string,
  dateIso: string,
  timeZone = "Asia/Tehran",
): Promise<WeeklyReport | null> {
  if (!isValidIsoDate(dateIso)) return null;
  const weekStart = jalaliWeekStartIso(dateIso);
  const weekEnd = addDays(weekStart, 6);
  const [aggregates, goalKcal, waterGoalMl] = await Promise.all([
    aggregateRange(userId, weekStart, weekEnd, timeZone),
    getGoalKcal(userId),
    getWaterGoalMl(userId),
  ]);
  const days = 7;
  const rate =
    aggregates.scheduledDays > 0 ? aggregates.habitCompletions / aggregates.scheduledDays : null;

  return {
    period: "weekly",
    weekStart,
    weekEnd,
    days,
    kcal: round0(aggregates.kcal),
    avgKcalPerDay: round0(aggregates.kcal / days),
    goalKcal,
    macros: roundMacros(aggregates.macros),
    water: { consumedMl: aggregates.waterMl, goalMl: waterGoalMl },
    workouts: { sessions: aggregates.workouts.sessions, minutes: round0(aggregates.workouts.minutes) },
    weight: {
      entries: aggregates.weight.entries,
      firstWeightKg: aggregates.weight.firstWeightKg,
      lastWeightKg: aggregates.weight.lastWeightKg,
      changeKg:
        aggregates.weight.firstWeightKg != null && aggregates.weight.lastWeightKg != null
          ? round1(aggregates.weight.lastWeightKg - aggregates.weight.firstWeightKg)
          : null,
    },
    habits: {
      completions: aggregates.habitCompletions,
      scheduledDays: aggregates.scheduledDays,
      rate: rate == null ? null : round1(rate),
    },
    smartCoach: buildSmartCoachWeekly({
      avgKcalPerDay: aggregates.kcal / days,
      goalKcal,
      waterMl: aggregates.waterMl,
      waterGoalMl,
      workoutSessions: aggregates.workouts.sessions,
      workoutMinutes: round0(aggregates.workouts.minutes),
      habitRate: rate,
      weekStart,
    }),
  };
}

/** Monthly report for the calendar month containing `dateIso`. */
export async function getMonthlyReport(
  userId: string,
  dateIso: string,
  timeZone = "Asia/Tehran",
): Promise<MonthlyReport | null> {
  if (!isValidIsoDate(dateIso)) return null;
  const monthStart = monthStartOf(dateIso);
  const days = monthDays(dateIso);
  const monthEnd = addDays(monthStart, days - 1);
  const [aggregates, goalKcal, waterGoalMl] = await Promise.all([
    aggregateRange(userId, monthStart, monthEnd, timeZone),
    getGoalKcal(userId),
    getWaterGoalMl(userId),
  ]);
  return {
    period: "monthly",
    monthStart,
    monthEnd,
    days,
    kcal: round0(aggregates.kcal),
    avgKcalPerDay: round0(aggregates.kcal / days),
    goalKcal,
    macros: roundMacros(aggregates.macros),
    water: { consumedMl: aggregates.waterMl, goalMl: waterGoalMl },
    workouts: { sessions: aggregates.workouts.sessions, minutes: round0(aggregates.workouts.minutes) },
    weight: {
      entries: aggregates.weight.entries,
      firstWeightKg: aggregates.weight.firstWeightKg,
      lastWeightKg: aggregates.weight.lastWeightKg,
      changeKg:
        aggregates.weight.firstWeightKg != null && aggregates.weight.lastWeightKg != null
          ? round1(aggregates.weight.lastWeightKg - aggregates.weight.firstWeightKg)
          : null,
    },
  };
}

/**
 * The weekly Smart Coach text (P5-T02). A deterministic template built
 * ONLY from the numbers above — never free AI prose, never an invented
 * figure, and never a promise about future weight.
 */
export function buildSmartCoachWeekly(input: {
  avgKcalPerDay: number;
  goalKcal: number;
  waterMl: number;
  waterGoalMl: number;
  workoutSessions: number;
  workoutMinutes: number;
  habitRate: number | null;
  weekStart: string;
}): SmartCoachWeekly {
  const { avgKcalPerDay, goalKcal, waterMl, waterGoalMl, workoutSessions, workoutMinutes, habitRate, weekStart } =
    input;
  const sections: string[] = [];

  const waterRatio = waterGoalMl > 0 ? waterMl / (waterGoalMl * 7) : 0;

  // Achievements (only what the data supports).
  const achievements: string[] = [];
  if (workoutMinutes >= 150) {
    achievements.push(`تمرینِ الأسبوع ${workoutMinutes} دقیقه و ${workoutSessions} جلسه — با وظیفه پیش رفت‌ی.`);
  } else if (workoutSessions > 0) {
    achievements.push(`${workoutSessions} جلسه تمرین در این الأسبوع ثبت شد.`);
  }
  if (waterRatio >= 0.8) {
    achievements.push(`آب: ${round0(waterRatio * 100)} درصد از هدف هفتگی را رسید.`);
  }
  if (habitRate != null && habitRate >= 0.8) {
    achievements.push(`عادت‌ها: ${round0(habitRate * 100)} درصد از روزهای برنامه‌ریزی‌شده کامل شد.`);
  }
  if (achievements.length > 0) {
    sections.push(`چه کار خوبی کردی: ${achievements.join(" ")}`);
  } else {
    sections.push("چه کار خوبی کردی: این الأسبوع هنوز داده کافی برای پیشرفت ثبت نشده — هر شروعی ارزش دارد.");
  }

  // Calorie honesty.
  if (goalKcal > 0) {
    const deviation = (avgKcalPerDay - goalKcal) / goalKcal;
    if (Math.abs(deviation) <= 0.1) {
      sections.push(
        `کالری: میانگین ${round0(avgKcalPerDay)} کیلوکیلوری در روز، در فاصلهِ هدف (${goalKcal} کالری) قرار دارد.`,
      );
    } else if (deviation < -0.15) {
      sections.push(
        `کالری: میانگین ${round0(avgKcalPerDay)} کیلوکیلوری در روز، پایین‌تر از هدف (${goalKcal}). اگر این با قصد تو است، ادامه بده؛ اگر نه، افزایش کوچک و ملایمِ کالری کمک می‌کند.`,
      );
    } else if (deviation > 0.15) {
      sections.push(
        `کالری: میانگین ${round0(avgKcalPerDay)} کیلوکیلوری در روز، بالاتر از هدف (${goalKcal}). کم‌کردن جزئیِ کالری می‌تواند کمک کند.`,
      );
    } else {
      sections.push(
        `کالری: میانگین ${round0(avgKcalPerDay)} کیلوکیلوری در روز، کمی از هدف (${goalKcal}) فاصله دارد.`,
      );
    }
  } else {
    sections.push("کالری: هنوز هدف کالری تعیین نشده؛ این بخش پس ازกำหนด‌کردن هدف көрсетіледі.");
  }

  // One concrete suggestion for next week — the weakest area wins.
  const suggestions: string[] = [];
  if (waterRatio < 0.7) {
    suggestions.push("پیشنهاد هفته بعد: آب را از صبح شروع کن تا آخر روز به هدف برس.");
  }
  if (workoutSessions < 3) {
    suggestions.push("پیشنهاد هفته بعد: یک جلسه تمرینِ کوتاه به الأسبوع اضافه کن.");
  }
  if (habitRate != null && habitRate < 0.5) {
    suggestions.push("پیشنهاد هفته بعد: عادت‌ها را کم‌کم — فقط یکی را أول هفته کامل کن.");
  }
  if (suggestions.length === 0) {
    suggestions.push("پیشنهاد هفته بعد: همان روال این الأسبوع را حفظ کن — تغییر پیاپی، روند را می‌سازد.");
  }
  sections.push(suggestions[0]);

  return {
    titleFa: `دستور هفتگی Smart Coach — هفته‌ی شروع‌شده ${weekStart}`,
    sectionsFa: sections,
    noteFa: "این متن فقط از داده‌های ثبت‌شده شما ساخته شده و هیچ پیش‌بینی دقیقی درباره وزن ندارد؛ روند، رقم دقیق نیست.",
  };
}
