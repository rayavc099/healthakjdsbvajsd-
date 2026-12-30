/**
 * P3-T04 — workout session & set service.
 *
 * Starts a workout session (from a plan or standalone), logs sets with actual
 * reps/weight/rest, records RPE and discomfort note at the end, and returns
 * session history. All operations are deterministic and user-scoped.
 */
import { and, asc, desc, eq } from "drizzle-orm";
import { getDb } from "@/data/db";
import * as schema from "@/data/schema";

export interface WorkoutSetInput {
  exerciseId: string;
  setOrder: number;
  targetReps: number | null;
  targetWeightKg: number | null;
  actualReps: number | null;
  actualWeightKg: number | null;
  restSeconds: number | null;
  performedAt: number | null;
}

export interface WorkoutSetView {
  id: string;
  exerciseId: string;
  setOrder: number;
  targetReps: number | null;
  targetWeightKg: number | null;
  actualReps: number | null;
  actualWeightKg: number | null;
  restSeconds: number | null;
  performedAt: number | null;
  completed: boolean;
}

export interface WorkoutSessionInput {
  userId: string;
  workoutPlanId: string | null;
  titleFa: string | null;
}

export interface WorkoutSessionView {
  id: string;
  userId: string;
  workoutPlanId: string | null;
  titleFa: string | null;
  startedAt: number;
  endedAt: number | null;
  perceivedExertion: number | null;
  discomfortNote: string | null;
  completed: boolean;
  createdAt: Date;
  sets: WorkoutSetView[];
}

function toMs(date: Date | null): number | null {
  return date ? date.getTime() : null;
}

export async function startWorkoutSession(
  input: WorkoutSessionInput,
): Promise<{ sessionId: string }> {
  const db = getDb();
  const [session] = await db
    .insert(schema.workoutSessions)
    .values({
      id: crypto.randomUUID(),
      userId: input.userId,
      workoutPlanId: input.workoutPlanId,
      titleFa: input.titleFa,
      startedAt: new Date(),
      completed: false,
    })
    .returning();
  return { sessionId: session.id };
}

export async function logWorkoutSet(
  sessionId: string,
  input: WorkoutSetInput,
): Promise<WorkoutSetView> {
  const db = getDb();

  const [existing] = await db
    .select()
    .from(schema.workoutSets)
    .where(
      and(
        eq(schema.workoutSets.workoutSessionId, sessionId),
        eq(schema.workoutSets.exerciseId, input.exerciseId),
        eq(schema.workoutSets.setOrder, input.setOrder),
      ),
    );

  let row: typeof schema.workoutSets.$inferSelect;
  if (existing) {
    [row] = await db
      .update(schema.workoutSets)
      .set({
        targetReps: input.targetReps,
        targetWeightKg: input.targetWeightKg,
        actualReps: input.actualReps,
        actualWeightKg: input.actualWeightKg,
        restSeconds: input.restSeconds,
        performedAt: input.performedAt ? new Date(input.performedAt) : new Date(),
      })
      .where(eq(schema.workoutSets.id, existing.id))
      .returning();
  } else {
    [row] = await db
      .insert(schema.workoutSets)
      .values({
        id: crypto.randomUUID(),
        workoutSessionId: sessionId,
        exerciseId: input.exerciseId,
        setOrder: input.setOrder,
        targetReps: input.targetReps,
        targetWeightKg: input.targetWeightKg,
        actualReps: input.actualReps,
        actualWeightKg: input.actualWeightKg,
        restSeconds: input.restSeconds,
        performedAt: input.performedAt ? new Date(input.performedAt) : new Date(),
      })
      .returning();
  }

  return {
    id: row.id,
    exerciseId: row.exerciseId,
    setOrder: row.setOrder,
    targetReps: row.targetReps,
    targetWeightKg: row.targetWeightKg,
    actualReps: row.actualReps,
    actualWeightKg: row.actualWeightKg,
    restSeconds: row.restSeconds,
    performedAt: toMs(row.performedAt),
    completed: row.actualReps != null && row.actualWeightKg != null,
  };
}

export async function getWorkoutSession(
  sessionId: string,
): Promise<WorkoutSessionView | null> {
  const db = getDb();

  const [session] = await db
    .select({
      id: schema.workoutSessions.id,
      userId: schema.workoutSessions.userId,
      workoutPlanId: schema.workoutSessions.workoutPlanId,
      titleFa: schema.workoutSessions.titleFa,
      startedAt: schema.workoutSessions.startedAt,
      endedAt: schema.workoutSessions.endedAt,
      perceivedExertion: schema.workoutSessions.perceivedExertion,
      discomfortNote: schema.workoutSessions.discomfortNote,
      completed: schema.workoutSessions.completed,
      createdAt: schema.workoutSessions.createdAt,
    })
    .from(schema.workoutSessions)
    .where(eq(schema.workoutSessions.id, sessionId))
    .limit(1);
  if (!session) return null;

  const setRows = await db
    .select({
      id: schema.workoutSets.id,
      exerciseId: schema.workoutSets.exerciseId,
      setOrder: schema.workoutSets.setOrder,
      targetReps: schema.workoutSets.targetReps,
      targetWeightKg: schema.workoutSets.targetWeightKg,
      actualReps: schema.workoutSets.actualReps,
      actualWeightKg: schema.workoutSets.actualWeightKg,
      restSeconds: schema.workoutSets.restSeconds,
      performedAt: schema.workoutSets.performedAt,
    })
    .from(schema.workoutSets)
    .where(eq(schema.workoutSets.workoutSessionId, sessionId))
    .orderBy(asc(schema.workoutSets.setOrder));

  return {
    id: session.id,
    userId: session.userId,
    workoutPlanId: session.workoutPlanId,
    titleFa: session.titleFa,
    startedAt: toMs(session.startedAt) ?? 0,
    endedAt: toMs(session.endedAt),
    perceivedExertion: session.perceivedExertion,
    discomfortNote: session.discomfortNote,
    completed: session.completed,
    createdAt: session.createdAt,
    sets: setRows.map((r) => ({
      id: r.id,
      exerciseId: r.exerciseId,
      setOrder: r.setOrder,
      targetReps: r.targetReps,
      targetWeightKg: r.targetWeightKg,
      actualReps: r.actualReps,
      actualWeightKg: r.actualWeightKg,
      restSeconds: r.restSeconds,
      performedAt: toMs(r.performedAt),
      completed: r.actualReps != null && r.actualWeightKg != null,
    })),
  };
}

export async function completeWorkoutSession(
  sessionId: string,
  perceivedExertion: number | null,
  discomfortNote: string | null,
): Promise<void> {
  const db = getDb();
  await db
    .update(schema.workoutSessions)
    .set({
      endedAt: new Date(),
      perceivedExertion,
      discomfortNote,
      completed: true,
    })
    .where(eq(schema.workoutSessions.id, sessionId));
}

export async function listWorkoutSessions(userId: string): Promise<
  Array<{
    id: string;
    titleFa: string | null;
    startedAt: number;
    endedAt: number | null;
    perceivedExertion: number | null;
    completed: boolean;
    setCount: number;
  }>
> {
  const db = getDb();

  const sessions = await db
    .select({
      id: schema.workoutSessions.id,
      titleFa: schema.workoutSessions.titleFa,
      startedAt: schema.workoutSessions.startedAt,
      endedAt: schema.workoutSessions.endedAt,
      perceivedExertion: schema.workoutSessions.perceivedExertion,
      completed: schema.workoutSessions.completed,
    })
    .from(schema.workoutSessions)
    .where(eq(schema.workoutSessions.userId, userId))
    .orderBy(desc(schema.workoutSessions.startedAt));

  const result: Array<{
    id: string;
    titleFa: string | null;
    startedAt: number;
    endedAt: number | null;
    perceivedExertion: number | null;
    completed: boolean;
    setCount: number;
  }> = [];

  for (const s of sessions) {
    const allSets = await db
      .select({ id: schema.workoutSets.id })
      .from(schema.workoutSets)
      .where(eq(schema.workoutSets.workoutSessionId, s.id));
    result.push({
      id: s.id,
      titleFa: s.titleFa,
      startedAt: toMs(s.startedAt) ?? 0,
      endedAt: toMs(s.endedAt),
      perceivedExertion: s.perceivedExertion,
      completed: s.completed,
      setCount: allSets.length,
    });
  }

  return result;
}
