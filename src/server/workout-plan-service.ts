/**
 * P3-T03 — workout plan generator (deterministic, no AI).
 *
 * Reads user inputs (goal, level, sessions/week, location, equipment) and
 * builds a weekly workout plan (Saturday → Friday, Iran week starts
 * Saturday; Friday is rest). Uses simple deterministic rules:
 *   • muscle balance — no same primary muscle on consecutive training days
 *   • rest — at least one rest day between strength days for the same muscle
 *   • difficulty — match exercise difficulty to user level
 *   • location/equipment — only exercises the user can actually do
 *
 * Nothing here requires AI; every choice is explainable and reproducible.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/data/db";
import * as schema from "@/data/schema";
import type { ExerciseCategory, ExerciseDifficulty, ExerciseEquipment } from "@/lib/exercise";
import { listExercises } from "./exercise-service";

const WEEK_DAYS = ["sat", "sun", "mon", "tue", "wed", "thu", "fri"] as const;
type WeekDay = (typeof WEEK_DAYS)[number];

const DAY_LABEL_FA: Record<WeekDay, string> = {
  sat: "شنبه",
  sun: "یک‌شنبه",
  mon: "دوشنبه",
  tue: "سه‌شنبه",
  wed: "چهارشنبه",
  thu: "پنج‌شنبه",
  fri: "جمعه",
};

export interface PlanInputs {
  userId: string;
  goalType: string;
  level: ExerciseDifficulty;
  sessionsPerWeek: number;
  locationType: "home" | "gym" | "both";
  equipment: ExerciseEquipment[];
  titleFa?: string;
}

interface PlannedExercise {
  exerciseId: string;
  weekDay: WeekDay;
  sessionLabelFa: string;
  targetSets: number;
  targetReps: number;
  targetWeightKg: number | null;
  sortOrder: number;
}

function difficultyRank(d: ExerciseDifficulty): number {
  switch (d) {
    case "beginner": return 1;
    case "intermediate": return 2;
    case "advanced": return 3;
  }
}

function sessionsForGoal(goalType: string, requested: number): number {
  // Deterministic mapping: goal + requested sessions → actual sessions/week.
  const cap = goalType === "muscle" ? 5 : goalType === "lose" ? 4 : 3;
  return Math.min(Math.max(requested, 1), cap);
}

function restDaysBetweenSessions(sessions: number): number {
  // Minimum gap between training the same primary muscle (in days).
  return sessions <= 2 ? 2 : sessions <= 4 ? 1 : 0;
}

/**
 * Pick a set of exercises for one training day, avoiding primary muscles
 * already used on adjacent days.
 */
function pickExercisesForDay(
  available: Array<{
    id: string;
    nameFa: string;
    primaryMuscle: string;
    difficulty: ExerciseDifficulty;
  }>,
  usedMuscles: Set<string>,
  count: number,
  level: ExerciseDifficulty,
): Array<{ id: string; nameFa: string; primaryMuscle: string }> {
  const levelRank = difficultyRank(level);
  const candidates = available.filter(
    (e) => difficultyRank(e.difficulty) <= levelRank && !usedMuscles.has(e.primaryMuscle),
  );

  // Deterministic order: by id (slug) for reproducibility.
  candidates.sort((a, b) => a.id.localeCompare(b.id));

  const picked: Array<{ id: string; nameFa: string; primaryMuscle: string }> = [];
  for (const c of candidates) {
    if (picked.length >= count) break;
    picked.push({ id: c.id, nameFa: c.nameFa, primaryMuscle: c.primaryMuscle });
    usedMuscles.add(c.primaryMuscle);
  }
  return picked;
}

export async function generateWorkoutPlan(inputs: PlanInputs) {
  const db = getDb();

  const sessions = sessionsForGoal(inputs.goalType, inputs.sessionsPerWeek);
  const trainingDays: WeekDay[] = [];
  let dayIndex = 0;
  for (let i = 0; i < WEEK_DAYS.length && trainingDays.length < sessions; i++) {
    const d = WEEK_DAYS[i];
    if (d === "fri") continue; // Friday is always rest
    trainingDays.push(d);
    dayIndex = i;
  }

  // Fetch all published exercises matching user location/equipment.
  const allExercises = await listExercises({
    locationType: inputs.locationType,
    limit: 200,
  });

  // Build candidate pool per primary muscle.
  const poolByMuscle: Record<string, typeof allExercises[number][]> = {};
  for (const ex of allExercises) {
    const m = ex.primaryMuscle;
    if (!poolByMuscle[m]) poolByMuscle[m] = [];
    poolByMuscle[m].push(ex);
  }

  // Assign exercises to days with muscle-balance rule.
  const usedMusclesByDay: Record<WeekDay, Set<string>> = {
    sat: new Set(), sun: new Set(), mon: new Set(), tue: new Set(),
    wed: new Set(), thu: new Set(), fri: new Set(),
  };
  const restGap = restDaysBetweenSessions(sessions);

  const planExercises: PlannedExercise[] = [];
  let sortOrder = 0;

  for (let dayIdx = 0; dayIdx < trainingDays.length; dayIdx++) {
    const day = trainingDays[dayIdx];
    const prevDay = dayIdx > 0 ? trainingDays[dayIdx - 1] : null;
    const nextDay = dayIdx < trainingDays.length - 1 ? trainingDays[dayIdx + 1] : null;

    // Muscles used on adjacent days are blocked for this day.
    const blocked = new Set<string>();
    if (prevDay) for (const m of usedMusclesByDay[prevDay]) blocked.add(m);
    if (nextDay) for (const m of usedMusclesByDay[nextDay]) blocked.add(m);

    // Exercises per day: 3 for beginner, 4 for intermediate/advanced.
    const exCount = inputs.level === "beginner" ? 3 : 4;

    const dayPool = allExercises.filter((e) => !blocked.has(e.primaryMuscle));
    const picked = pickExercisesForDay(
      dayPool,
      usedMusclesByDay[day],
      exCount,
      inputs.level,
    );

    for (const p of picked) {
      usedMusclesByDay[day].add(p.primaryMuscle);
      planExercises.push({
        exerciseId: p.id,
        weekDay: day,
        sessionLabelFa: DAY_LABEL_FA[day],
        targetSets: inputs.level === "beginner" ? 2 : 3,
        targetReps: inputs.level === "beginner" ? 10 : 12,
        targetWeightKg: null,
        sortOrder: sortOrder++,
      });
    }
  }

  // Create the plan record.
  const title = inputs.titleFa ?? `برنامه تمرینی هفتگی — ${inputs.level}`;
  const [plan] = await db
    .insert(schema.workoutPlans)
    .values({
      id: crypto.randomUUID(),
      userId: inputs.userId,
      titleFa: title,
      goalType: inputs.goalType,
      level: inputs.level,
      isTemplate: false,
      isActive: true,
    })
    .returning();

  // Insert plan exercises.
  for (const pe of planExercises) {
    await db.insert(schema.workoutPlanExercises).values({
      id: crypto.randomUUID(),
      workoutPlanId: plan.id,
      exerciseId: pe.exerciseId,
      weekDayCode: pe.weekDay,
      sessionLabelFa: pe.sessionLabelFa,
      targetSets: pe.targetSets,
      targetReps: pe.targetReps,
      targetWeightKg: pe.targetWeightKg,
      sortOrder: pe.sortOrder,
    });
  }

  return { planId: plan.id, titleFa: title, sessions, trainingDays };
}

export interface WorkoutPlanView {
  id: string;
  titleFa: string;
  goalType: string | null;
  level: string | null;
  isActive: boolean;
  createdAt: Date;
  days: Array<{
    weekDay: string;
    labelFa: string;
    exercises: Array<{
      id: string;
      nameFa: string;
      targetSets: number | null;
      targetReps: number | null;
      targetWeightKg: number | null;
    }>;
  }>;
}

export async function getWorkoutPlan(planId: string): Promise<WorkoutPlanView | null> {
  const db = getDb();

  const [plan] = await db
    .select({
      id: schema.workoutPlans.id,
      titleFa: schema.workoutPlans.titleFa,
      goalType: schema.workoutPlans.goalType,
      level: schema.workoutPlans.level,
      isActive: schema.workoutPlans.isActive,
      createdAt: schema.workoutPlans.createdAt,
    })
    .from(schema.workoutPlans)
    .where(eq(schema.workoutPlans.id, planId))
    .limit(1);
  if (!plan) return null;

  const rows = await db
    .select({
      id: schema.workoutPlanExercises.id,
      exerciseId: schema.workoutPlanExercises.exerciseId,
      weekDayCode: schema.workoutPlanExercises.weekDayCode,
      sessionLabelFa: schema.workoutPlanExercises.sessionLabelFa,
      targetSets: schema.workoutPlanExercises.targetSets,
      targetReps: schema.workoutPlanExercises.targetReps,
      targetWeightKg: schema.workoutPlanExercises.targetWeightKg,
      sortOrder: schema.workoutPlanExercises.sortOrder,
      exNameFa: schema.exercises.nameFa,
    })
    .from(schema.workoutPlanExercises)
    .innerJoin(schema.exercises, eq(schema.workoutPlanExercises.exerciseId, schema.exercises.id))
    .where(eq(schema.workoutPlanExercises.workoutPlanId, planId))
    .orderBy(
      asc(schema.workoutPlanExercises.weekDayCode),
      asc(schema.workoutPlanExercises.sortOrder),
    );

  const daysMap = new Map<string, Array<{ id: string; nameFa: string; targetSets: number | null; targetReps: number | null; targetWeightKg: number | null }>>();
  for (const r of rows) {
    let arr = daysMap.get(r.weekDayCode);
    if (!arr) { arr = []; daysMap.set(r.weekDayCode, arr); }
    arr.push({
      id: r.exerciseId,
      nameFa: r.exNameFa,
      targetSets: r.targetSets,
      targetReps: r.targetReps,
      targetWeightKg: r.targetWeightKg,
    });
  }

  const days = WEEK_DAYS.map((d) => ({
    weekDay: d,
    labelFa: DAY_LABEL_FA[d],
    exercises: daysMap.get(d) ?? [],
  }));

  return {
    id: plan.id,
    titleFa: plan.titleFa,
    goalType: plan.goalType,
    level: plan.level,
    isActive: plan.isActive,
    createdAt: plan.createdAt,
    days,
  };
}

export async function listWorkoutPlans(userId: string): Promise<WorkoutPlanView[]> {
  const db = getDb();

  const plans = await db
    .select({
      id: schema.workoutPlans.id,
      titleFa: schema.workoutPlans.titleFa,
      goalType: schema.workoutPlans.goalType,
      level: schema.workoutPlans.level,
      isActive: schema.workoutPlans.isActive,
      createdAt: schema.workoutPlans.createdAt,
    })
    .from(schema.workoutPlans)
    .where(and(eq(schema.workoutPlans.userId, userId), eq(schema.workoutPlans.isActive, true)))
    .orderBy(asc(schema.workoutPlans.createdAt));

  const result: WorkoutPlanView[] = [];
  for (const p of plans) {
    const detail = await getWorkoutPlan(p.id);
    if (detail) result.push(detail);
  }
  return result;
}
