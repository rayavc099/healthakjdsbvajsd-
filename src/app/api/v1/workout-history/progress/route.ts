/**
 * GET /api/v1/workout-history/progress?exerciseId=...&days=180
 *
 * Strength progress points for a specific exercise over time.
 *
 * P3-T05 — workout history & analytics (spec 8.6).
 */
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getExerciseProgress } from "@/server/workout-history-service";

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const url = new URL(request.url);
  const exerciseId = url.searchParams.get("exerciseId");
  const daysRaw = url.searchParams.get("days");
  const days = daysRaw == null ? 180 : Number(daysRaw);

  if (!exerciseId) {
    return jsonError("VALIDATION_ERROR", "شناسهحركة الزامی است.", 422);
  }
  if (!Number.isInteger(days) || days < 1 || days > 365) {
    return jsonError("VALIDATION_ERROR", "تعداد روزها باید عدد صحیح بین ۱ تا ۳۶۵ باشد.", 422);
  }

  const progress = await getExerciseProgress(user.id, exerciseId, days);
  return Response.json({ ok: true, count: progress.length, items: progress });
}
