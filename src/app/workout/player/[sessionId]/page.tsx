/**
 * P3-T04 — workout player page (server).
 *
 * Fetches the workout session and its plan exercises, then renders the
 * interactive player client component.
 */
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/server/auth";
import { getWorkoutSession } from "@/server/workout-session-service";
import { getWorkoutPlan } from "@/server/workout-plan-service";
import { PlayerClient } from "./PlayerClient";
import styles from "./player.module.css";

export default async function WorkoutPlayerPage({
  params,
}: { params: Promise<{ sessionId: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/workout");

  const { sessionId } = await params;

  const session = await getWorkoutSession(sessionId);
  if (!session) redirect("/workout");
  if (session.userId !== user.id) redirect("/workout");

  let planExercises: Array<{
    exerciseId: string;
    weekDay: string;
    sessionLabelFa: string;
    targetSets: number | null;
    targetReps: number | null;
    targetWeightKg: number | null;
    sortOrder: number;
  }> | null = null;

  if (session.workoutPlanId) {
    const plan = await getWorkoutPlan(session.workoutPlanId);
    if (plan) {
      planExercises = plan.days.flatMap((day) =>
        day.exercises.map((ex) => ({
          exerciseId: ex.id,
          weekDay: day.weekDay,
          sessionLabelFa: day.labelFa,
          targetSets: ex.targetSets,
          targetReps: ex.targetReps,
          targetWeightKg: ex.targetWeightKg,
          sortOrder: ex.targetSets != null ? 0 : 0,
        })),
      );
    }
  }

  return (
    <div className={styles.wrapper}>
      <PlayerClient
        session={session}
        planExercises={planExercises}
      />
    </div>
  );
}
