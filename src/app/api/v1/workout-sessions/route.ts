/**
 * GET /api/v1/workout-sessions — list the user's workout sessions.
 * POST /api/v1/workout-sessions — start a new workout session.
 *
 * P3-T04 — workout player (spec 8.5).
 */
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import {
  startWorkoutSession,
  listWorkoutSessions,
  type WorkoutSessionInput,
} from "@/server/workout-session-service";

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const sessions = await listWorkoutSessions(user.id);
  return Response.json({ ok: true, count: sessions.length, items: sessions });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return jsonError("VALIDATION_ERROR", "بدن درخواست معتبر نیست.", 422);
  }

  const workoutPlanId = body.workoutPlanId ?? null;
  const titleFa =
    typeof body.titleFa === "string" ? body.titleFa : null;

  const input: WorkoutSessionInput = {
    userId: user.id,
    workoutPlanId,
    titleFa,
  };

  const result = await startWorkoutSession(input);
  return Response.json({ ok: true, ...result });
}
