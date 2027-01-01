import { getCurrentUser } from "@/server/auth";
import {
  getDailyReport,
  getMonthlyReport,
  getWeeklyReport,
} from "@/server/reports-service";
import { jsonError } from "@/server/http";
import { isValidIsoDate } from "@/lib/meal-plan";
import { todayInTimeZone } from "@/lib/meal";

/**
 * GET /api/v1/reports?period=daily|weekly|monthly&date=YYYY-MM-DD
 *
 * Period reports over the user's own logged data: calories, macros, water,
 * workouts, weight trend and habits — plus the deterministic weekly Smart
 * Coach text. `date` anchors the window: the day itself, the Saturday-start
 * week that contains it, or the calendar month that contains it.
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const url = new URL(request.url);
  const period = url.searchParams.get("period") ?? "weekly";
  if (!["daily", "weekly", "monthly"].includes(period)) {
    return jsonError("VALIDATION_ERROR", "دوره باید روزانه، هفتگی یا ماهانه باشد.", 422);
  }
  const rawDate = url.searchParams.get("date");
  const date =
    rawDate ?? todayInTimeZone(user.timezone ?? "Asia/Tehran");
  if (!isValidIsoDate(date)) {
    return jsonError("VALIDATION_ERROR", "قالب تاریخ باید YYYY-MM-DD باشد.", 422);
  }
  const timeZone = user.timezone ?? "Asia/Tehran";

  const report =
    period === "daily"
      ? await getDailyReport(user.id, date, timeZone)
      : period === "weekly"
        ? await getWeeklyReport(user.id, date, timeZone)
        : await getMonthlyReport(user.id, date, timeZone);

  if (!report) return jsonError("VALIDATION_ERROR", "تاریخ معتبر نیست.", 422);
  return Response.json({ ok: true, report });
}
