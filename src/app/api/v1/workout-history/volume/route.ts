/**
 * GET /api/v1/workout-history/volume?weeks=12
 *
 * Weekly volume: sessions, sets, reps, weight per week.
 *
 * P3-T05 — workout history & analytics (spec 8.6).
 */
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getWeeklyVolume } from "@/server/workout-history-service";

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const url = new URL(request.url);
  const weeksRaw = url.searchParams.get("weeks");
  const weeks = weeksRaw == null ? 12 : Number(weeksRaw);
  if (!Number.isInteger(weeks) || weeks < 1 || weeks > 52) {
    return jsonError("VALIDATION_ERROR", "تعداد هفته‌ها باید عدد صحیح بین ۱ تا ۵۲ باشد.", 422);
  }

  const volume = await getWeeklyVolume(user.id, weeks);
  return Response.json({ ok: true, count: volume.length, items: volume });
}
