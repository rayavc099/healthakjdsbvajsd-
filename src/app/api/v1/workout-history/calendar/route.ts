/**
 * GET /api/v1/workout-history/calendar?days=90
 *
 * Workout calendar: sessions per day for the last N days.
 *
 * P3-T05 — workout history & analytics (spec 8.6).
 */
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getWorkoutCalendar } from "@/server/workout-history-service";

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const url = new URL(request.url);
  const daysRaw = url.searchParams.get("days");
  const days = daysRaw == null ? 90 : Number(daysRaw);
  if (!Number.isInteger(days) || days < 1 || days > 365) {
    return jsonError("VALIDATION_ERROR", "تعداد روزها باید عدد صحیح بین ۱ تا ۳۶۵ باشد.", 422);
  }

  const calendar = await getWorkoutCalendar(user.id, days);
  return Response.json({ ok: true, count: calendar.length, items: calendar });
}
