/**
 * GET /api/v1/exercises/{id}
 *
 * Single exercise detail with its media (images, animations, videos).
 *
 * P3-T01 — exercise library (spec 8.2).
 */
import { getCurrentUser } from "@/server/auth";
import { getExercise } from "@/server/exercise-service";
import { jsonError } from "@/server/http";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const { id } = await context.params;
  const exercise = await getExercise(id);
  if (!exercise) return jsonError("NOT_FOUND", "حرکت پیدا نشد.", 404);

  return Response.json({ ok: true, exercise });
}
