/**
 * GET /api/v1/workout-sessions/{id} — get a session with its sets.
 * PATCH /api/v1/workout-sessions/{id} — complete a session with RPE and note.
 *
 * P3-T04 — workout player (spec 8.5).
 */
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import {
  getWorkoutSession,
  completeWorkoutSession,
} from "@/server/workout-session-service";

export async function GET(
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

  return Response.json({ ok: true, session });
}

export async function PATCH(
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

  const perceivedExertion = body.perceivedExertion;
  const discomfortNote =
    typeof body.discomfortNote === "string" ? body.discomfortNote : null;

  if (perceivedExertion != null) {
    const rpe = Number(perceivedExertion);
    if (!Number.isInteger(rpe) || rpe < 1 || rpe > 10) {
      return jsonError(
        "VALIDATION_ERROR",
        "سختی محسوس باید عدد صحیح بین ۱ تا ۱۰ باشد.",
        422,
      );
    }
  }

  await completeWorkoutSession(
    id,
    perceivedExertion != null ? Number(perceivedExertion) : null,
    discomfortNote,
  );

  return Response.json({ ok: true });
}
