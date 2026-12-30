/**
 * POST /api/v1/workout-sessions/{id}/sets — log a set for a session.
 *
 * P3-T04 — workout player (spec 8.5).
 */
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import {
  getWorkoutSession,
  logWorkoutSet,
  type WorkoutSetInput,
} from "@/server/workout-session-service";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const { id } = await params;
  const session = await getWorkoutSession(id);
  if (!session) return jsonError("NOT_FOUND", "جلسه پیدا نشد.", 404);
  if (session.userId !== user.id) {
    return jsonError("FORBIDDEN", "دسترسی به این جلسه مجاز نیست.", 403);
  }

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return jsonError("VALIDATION_ERROR", "بدن درخواست معتبر نیست.", 422);
  }

  const exerciseId = body.exerciseId;
  const setOrder = body.setOrder;
  const targetReps = body.targetReps;
  const targetWeightKg = body.targetWeightKg;
  const actualReps = body.actualReps;
  const actualWeightKg = body.actualWeightKg;
  const restSeconds = body.restSeconds;
  const performedAt = body.performedAt;

  if (exerciseId == null || setOrder == null) {
    return jsonError(
      "VALIDATION_ERROR",
      "شناسه حرکت و ترتیب ست الزامی هستند.",
      422,
    );
  }
  if (!Number.isInteger(setOrder) || setOrder < 1) {
    return jsonError(
      "VALIDATION_ERROR",
      "ترتیب ست باید عدد صحیح مثبت باشد.",
      422,
    );
  }

  const input: WorkoutSetInput = {
    exerciseId,
    setOrder,
    targetReps: targetReps != null ? Number(targetReps) : null,
    targetWeightKg: targetWeightKg != null ? Number(targetWeightKg) : null,
    actualReps: actualReps != null ? Number(actualReps) : null,
    actualWeightKg: actualWeightKg != null ? Number(actualWeightKg) : null,
    restSeconds: restSeconds != null ? Number(restSeconds) : null,
    performedAt: performedAt != null ? Number(performedAt) : null,
  };

  const set = await logWorkoutSet(id, input);
  return Response.json({ ok: true, set });
}
