/**
 * P3-T05 — workout history & basic analytics.
 *
 * Provides:
 *   • workout calendar (sessions grouped by day/week)
 *   • weekly volume (sets, reps, weight per week)
 *   • strength progress per exercise (max actual weight over time)
 *   • personal records per exercise (best actual reps + weight)
 *   • deterministic next-session suggestion (no AI)
 *
 * Everything is computed from `workout_sessions` + `workout_sets` + `exercises`.
 */
import { and, asc, desc, eq, gte, lte, sql } from "drizzle-orm";
import { getDb } from "@/data/db";
import * as schema from "@/data/schema";

export interface CalendarDay {
  date: string; // YYYY-MM-DD
  sessionCount: number;
  completedCount: number;
  totalSets: number;
}

export interface WeeklyVolume {
  weekStart: string; // YYYY-MM-DD (Saturday = Iran week start)
  sessions: number;
  totalSets: number;
  totalReps: number;
  totalWeightKg: number;
}

export interface ExerciseProgressPoint {
  date: string; // YYYY-MM-DD
  exerciseId: string;
  exerciseNameFa: string;
  maxWeightKg: number | null;
  totalReps: number;
  setCount: number;
}

export interface PersonalRecord {
  exerciseId: string;
  exerciseNameFa: string;
  bestWeightKg: number | null;
  bestWeightDate: string | null;
  bestReps: number | null;
  bestRepsDate: string | null;
}

export interface NextSessionSuggestion {
  suggestedExercises: Array<{
    exerciseId: string;
    exerciseNameFa: string;
    suggestedSets: number;
    suggestedReps: number;
    suggestedWeightKg: number | null;
    reason: string;
  }>;
  restDaysSinceLastSession: number;
}

/** Get calendar data for a user over the last N days. */
export async function getWorkoutCalendar(
  userId: string,
  days: number = 90,
): Promise<CalendarDay[]> {
  const db = getDb();
  const endDate = new Date();
  endDate.setHours(23, 59, 59, 999);
  const startDate = new Date();
  startDate.setDate(startDate.getDate() - days + 1);
  startDate.setHours(0, 0, 0, 0);

  const sessions = await db
    .select({
      id: schema.workoutSessions.id,
      startedAt: schema.workoutSessions.startedAt,
      completed: schema.workoutSessions.completed,
    })
    .from(schema.workoutSessions)
    .where(
      and(
        eq(schema.workoutSessions.userId, userId),
        gte(schema.workoutSessions.startedAt, startDate),
        lte(schema.workoutSessions.startedAt, endDate),
      ),
    )
    .orderBy(asc(schema.workoutSessions.startedAt));

  // Build per-day aggregation
  const dayMap = new Map<string, CalendarDay>();
  const today = new Date();
  for (let i = 0; i < days; i++) {
    const d = new Date();
    d.setDate(today.getDate() - (days - 1 - i));
    d.setHours(0, 0, 0, 0);
    const key = d.toISOString().slice(0, 10);
    dayMap.set(key, { date: key, sessionCount: 0, completedCount: 0, totalSets: 0 });
  }

  for (const s of sessions) {
    const started = new Date(s.startedAt);
    const key = started.toISOString().slice(0, 10);
    const day = dayMap.get(key);
    if (day) {
      day.sessionCount += 1;
      if (s.completed) day.completedCount += 1;
    }
  }

  // Count sets per day
  const sessionIds = sessions.map((s) => s.id);
  if (sessionIds.length > 0) {
    const setRows = await db
      .select({
        workoutSessionId: schema.workoutSets.workoutSessionId,
        id: schema.workoutSets.id,
      })
      .from(schema.workoutSets)
      .where(and(eq(schema.workoutSets.workoutSessionId, sessionIds[0])));
    // Fallback: simple count per session via individual queries is too slow;
    // instead we do one query with IN (SQLite supports it via inArray).
    const { inArray } = await import("drizzle-orm");
    const allSets = await db
      .select({
        workoutSessionId: schema.workoutSets.workoutSessionId,
        id: schema.workoutSets.id,
      })
      .from(schema.workoutSets)
      .where(inArray(schema.workoutSets.workoutSessionId, sessionIds));

    const setsBySession = new Map<string, number>();
    for (const st of allSets) {
      setsBySession.set(st.workoutSessionId, (setsBySession.get(st.workoutSessionId) ?? 0) + 1);
    }

    for (const s of sessions) {
      const started = new Date(s.startedAt);
      const key = started.toISOString().slice(0, 10);
      const day = dayMap.get(key);
      if (day) {
        day.totalSets += setsBySession.get(s.id) ?? 0;
      }
    }
  }

  return Array.from(dayMap.values());
}

/** Get weekly volume for the last N weeks. */
export async function getWeeklyVolume(
  userId: string,
  weeks: number = 12,
): Promise<WeeklyVolume[]> {
  const db = getDb();
  const today = new Date();
  // Iran week starts Saturday; find the most recent Saturday
  const dayOfWeek = today.getDay(); // 0=Sun, 1=Mon, ... 6=Sat
  const daysSinceSaturday = (dayOfWeek + 1) % 7; // days since last Saturday
  const lastSaturday = new Date(today);
  lastSaturday.setDate(today.getDate() - daysSinceSaturday);
  lastSaturday.setHours(0, 0, 0, 0);

  const startDate = new Date(lastSaturday);
  startDate.setDate(lastSaturday.getDate() - (weeks - 1) * 7);

  const sessions = await db
    .select({
      id: schema.workoutSessions.id,
      startedAt: schema.workoutSessions.startedAt,
      completed: schema.workoutSessions.completed,
    })
    .from(schema.workoutSessions)
    .where(
      and(
        eq(schema.workoutSessions.userId, userId),
        gte(schema.workoutSessions.startedAt, startDate),
        lte(schema.workoutSessions.startedAt, today),
      ),
    )
    .orderBy(asc(schema.workoutSessions.startedAt));

  const sessionIds = sessions.map((s) => s.id);
  const setsBySession = new Map<string, { sets: number; reps: number; weight: number }>();
  if (sessionIds.length > 0) {
    const { inArray } = await import("drizzle-orm");
    const allSets = await db
      .select({
        workoutSessionId: schema.workoutSets.workoutSessionId,
        actualReps: schema.workoutSets.actualReps,
        actualWeightKg: schema.workoutSets.actualWeightKg,
      })
      .from(schema.workoutSets)
      .where(inArray(schema.workoutSets.workoutSessionId, sessionIds));

    for (const st of allSets) {
      const cur = setsBySession.get(st.workoutSessionId) ?? { sets: 0, reps: 0, weight: 0 };
      cur.sets += 1;
      if (st.actualReps != null) cur.reps += st.actualReps;
      if (st.actualWeightKg != null) cur.weight += st.actualWeightKg;
      setsBySession.set(st.workoutSessionId, cur);
    }
  }

  // Build weekly buckets
  const weekMap = new Map<string, WeeklyVolume>();
  for (let w = 0; w < weeks; w++) {
    const wkStart = new Date(lastSaturday);
    wkStart.setDate(lastSaturday.getDate() - (weeks - 1 - w) * 7);
    wkStart.setHours(0, 0, 0, 0);
    const wkEnd = new Date(wkStart);
    wkEnd.setDate(wkEnd.getDate() + 6);
    wkEnd.setHours(23, 59, 59, 999);
    const key = wkStart.toISOString().slice(0, 10);
    weekMap.set(key, {
      weekStart: key,
      sessions: 0,
      totalSets: 0,
      totalReps: 0,
      totalWeightKg: 0,
    });
  }

  for (const s of sessions) {
    const started = new Date(s.startedAt);
    // Find which week this belongs to
    const startedDay = started.getDay();
    const daysSinceSat = (startedDay + 1) % 7;
    const satOfWeek = new Date(started);
    satOfWeek.setDate(started.getDate() - daysSinceSat);
    satOfWeek.setHours(0, 0, 0, 0);
    const key = satOfWeek.toISOString().slice(0, 10);
    const week = weekMap.get(key);
    if (week) {
      week.sessions += 1;
      const agg = setsBySession.get(s.id);
      if (agg) {
        week.totalSets += agg.sets;
        week.totalReps += agg.reps;
        week.totalWeightKg += agg.weight;
      }
    }
  }

  return Array.from(weekMap.values());
}

/** Get strength progress points for a specific exercise over time. */
export async function getExerciseProgress(
  userId: string,
  exerciseId: string,
  days: number = 180,
): Promise<ExerciseProgressPoint[]> {
  const db = getDb();
  const endDate = new Date();
  endDate.setHours(23, 59, 59, 999);
  const startDate = new Date();
  startDate.setDate(startDate.getDate() - days + 1);
  startDate.setHours(0, 0, 0, 0);

  const sessions = await db
    .select({
      id: schema.workoutSessions.id,
      startedAt: schema.workoutSessions.startedAt,
    })
    .from(schema.workoutSessions)
    .where(
      and(
        eq(schema.workoutSessions.userId, userId),
        gte(schema.workoutSessions.startedAt, startDate),
        lte(schema.workoutSessions.startedAt, endDate),
      ),
    )
    .orderBy(asc(schema.workoutSessions.startedAt));

  const sessionIds = sessions.map((s) => s.id);
  const [exRow] = await db
    .select({ nameFa: schema.exercises.nameFa })
    .from(schema.exercises)
    .where(eq(schema.exercises.id, exerciseId))
    .limit(1);
  const exerciseNameFa = exRow?.nameFa ?? exerciseId;

  const points: ExerciseProgressPoint[] = [];
  if (sessionIds.length > 0) {
    const { inArray } = await import("drizzle-orm");
    const allSets = await db
      .select({
        workoutSessionId: schema.workoutSets.workoutSessionId,
        actualReps: schema.workoutSets.actualReps,
        actualWeightKg: schema.workoutSets.actualWeightKg,
        performedAt: schema.workoutSets.performedAt,
      })
      .from(schema.workoutSets)
      .where(
        and(
          inArray(schema.workoutSets.workoutSessionId, sessionIds),
          eq(schema.workoutSets.exerciseId, exerciseId),
        ),
      )
      .orderBy(asc(schema.workoutSets.performedAt));

    // Group by date
    const dayMap = new Map<string, { maxWeight: number | null; totalReps: number; setCount: number }>();
    for (const st of allSets) {
      const performed = st.performedAt ? new Date(st.performedAt) : new Date();
      const key = performed.toISOString().slice(0, 10);
      const cur = dayMap.get(key) ?? { maxWeight: null, totalReps: 0, setCount: 0 };
      cur.setCount += 1;
      if (st.actualReps != null) cur.totalReps += st.actualReps;
      if (st.actualWeightKg != null) {
        if (cur.maxWeight === null || st.actualWeightKg > cur.maxWeight) {
          cur.maxWeight = st.actualWeightKg;
        }
      }
      dayMap.set(key, cur);
    }

    for (const [date, data] of dayMap.entries()) {
      points.push({
        date,
        exerciseId,
        exerciseNameFa,
        maxWeightKg: data.maxWeight,
        totalReps: data.totalReps,
        setCount: data.setCount,
      });
    }
    points.sort((a, b) => a.date.localeCompare(b.date));
  }

  return points;
}

/** Get personal records per exercise for a user. */
export async function getPersonalRecords(userId: string): Promise<PersonalRecord[]> {
  const db = getDb();

  const sessions = await db
    .select({
      id: schema.workoutSessions.id,
      startedAt: schema.workoutSessions.startedAt,
    })
    .from(schema.workoutSessions)
    .where(eq(schema.workoutSessions.userId, userId));

  const sessionIds = sessions.map((s) => s.id);
  const records: PersonalRecord[] = [];

  if (sessionIds.length > 0) {
    const { inArray } = await import("drizzle-orm");
    const allSets = await db
      .select({
        workoutSessionId: schema.workoutSets.workoutSessionId,
        exerciseId: schema.workoutSets.exerciseId,
        actualReps: schema.workoutSets.actualReps,
        actualWeightKg: schema.workoutSets.actualWeightKg,
        performedAt: schema.workoutSets.performedAt,
      })
      .from(schema.workoutSets)
      .where(inArray(schema.workoutSets.workoutSessionId, sessionIds));

    // Group by exercise
    const exerciseMap = new Map<string, {
      exerciseId: string;
      bestWeight: number | null;
      bestWeightDate: string | null;
      bestReps: number | null;
      bestRepsDate: string | null;
    }>();

    const sessionDateMap = new Map<string, string>();
    for (const s of sessions) {
      sessionDateMap.set(s.id, new Date(s.startedAt).toISOString().slice(0, 10));
    }

    for (const st of allSets) {
      if (!st.exerciseId) continue;
      let cur = exerciseMap.get(st.exerciseId);
      if (!cur) {
        cur = { exerciseId: st.exerciseId, bestWeight: null, bestWeightDate: null, bestReps: null, bestRepsDate: null };
        exerciseMap.set(st.exerciseId, cur);
      }
      const date = sessionDateMap.get(st.workoutSessionId) ?? "";
      if (st.actualWeightKg != null) {
        if (cur.bestWeight === null || st.actualWeightKg > cur.bestWeight) {
          cur.bestWeight = st.actualWeightKg;
          cur.bestWeightDate = date;
        }
      }
      if (st.actualReps != null) {
        if (cur.bestReps === null || st.actualReps > cur.bestReps) {
          cur.bestReps = st.actualReps;
          cur.bestRepsDate = date;
        }
      }
    }

    // Fetch exercise names
    const exerciseIds = Array.from(exerciseMap.keys());
    const exNames = await db
      .select({ id: schema.exercises.id, nameFa: schema.exercises.nameFa })
      .from(schema.exercises)
      .where(inArray(schema.exercises.id, exerciseIds));
    const nameMap = new Map<string, string>();
    for (const e of exNames) nameMap.set(e.id, e.nameFa);

    for (const [, rec] of exerciseMap.entries()) {
      records.push({
        exerciseId: rec.exerciseId,
        exerciseNameFa: nameMap.get(rec.exerciseId) ?? rec.exerciseId,
        bestWeightKg: rec.bestWeight,
        bestWeightDate: rec.bestWeightDate,
        bestReps: rec.bestReps,
        bestRepsDate: rec.bestRepsDate,
      });
    }
    records.sort((a, b) => a.exerciseNameFa.localeCompare(b.exerciseNameFa));
  }

  return records;
}

/** Deterministic next-session suggestion (no AI). */
export async function suggestNextSession(userId: string): Promise<NextSessionSuggestion> {
  const db = getDb();

  // Get last session date
  const [lastSession] = await db
    .select({ startedAt: schema.workoutSessions.startedAt })
    .from(schema.workoutSessions)
    .where(eq(schema.workoutSessions.userId, userId))
    .orderBy(desc(schema.workoutSessions.startedAt))
    .limit(1);

  let restDays = 0;
  if (lastSession) {
    const last = new Date(lastSession.startedAt);
    const now = new Date();
    const diffMs = now.getTime() - last.getTime();
    restDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  }

  // Get personal records to base suggestions on
  const records = await getPersonalRecords(userId);

  const suggested = records.map((rec) => {
    const suggestedSets = rec.bestWeightKg != null ? 3 : 2;
    const suggestedReps = rec.bestReps != null ? Math.max(8, rec.bestReps) : 10;
    const suggestedWeightKg = rec.bestWeightKg != null ? rec.bestWeightKg : null;
    let reason = "";
    if (rec.bestWeightKg != null && rec.bestReps != null) {
      reason = "رکورد قبلی شما: " + rec.bestWeightKg + " kg × " + rec.bestReps + " تکرار —量 را کمی بیشتر کنید.";
    } else if (rec.bestWeightKg != null) {
      reason = "بیشترین وزن قبلی: " + rec.bestWeightKg + " kg — برای تکرار بیشتر تلاش کنید.";
    } else {
      reason = "هنوز رکوردی ثبت نشده — با وزن हलکے شروع کنید."
    }
    return {
      exerciseId: rec.exerciseId,
      exerciseNameFa: rec.exerciseNameFa,
      suggestedSets,
      suggestedReps,
      suggestedWeightKg,
      reason,
    };
  });

  // Sort: exercises with records first, then by name
  suggested.sort((a, b) => {
    const aHasRecord = a.suggestedWeightKg != null;
    const bHasRecord = b.suggestedWeightKg != null;
    if (aHasRecord && !bHasRecord) return -1;
    if (!aHasRecord && bHasRecord) return 1;
    return a.exerciseNameFa.localeCompare(b.exerciseNameFa);
  });

  return {
    suggestedExercises: suggested,
    restDaysSinceLastSession: restDays,
  };
}
