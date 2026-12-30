import { getCurrentUser } from "@/server/auth";
import { getWeekPlan, saveWeekDraft } from "@/server/meal-plan-service";
import { jsonError, readJsonBody } from "@/server/http";
import { isValidIsoDate, jalaliWeekStartIso } from "@/lib/meal-plan";

/**
 * GET  /api/v1/meal-plans/week?startDate=YYYY-MM-DD
 * POST /api/v1/meal-plans/week
 *
 * The weekly Jalali plan (P2-T03). The week always starts on Saturday and
 * ends on Friday, whatever day the request names.
 *
 * The GET returns the seven days with their entries, the calorie and macro
 * totals of each day, the day's target from the user's stored goal, and the
 * allergens of the week that conflict with the user's own allergies.
 *
 * The POST saves a CONFIRMED draft — a draft is never activated without the
 * user saying so (spec 6.3).
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const url = new URL(request.url);
  const raw = url.searchParams.get("startDate");
  if (raw && !isValidIsoDate(raw)) {
    return jsonError("VALIDATION_ERROR", "تاریخ شروع هفته معتبر نیست.", 422);
  }
  const startDate = raw ?? new Date().toISOString().slice(0, 10);

  const week = await getWeekPlan(user.id, startDate);
  return Response.json({ ok: true, ...week });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const body = await readJsonBody<{
    startDate?: string;
    entries?: Array<{ plannedDate: string; mealType: string; recipeId: string; servings?: number }>;
  }>(request);
  if (!body) return jsonError("VALIDATION_ERROR", "بدنه درخواست نامعتبر است.", 422);
  if (!Array.isArray(body.entries)) {
    return jsonError("VALIDATION_ERROR", "فهرست وعده‌های برنامه ناقص است.", 422);
  }
  if (body.startDate && !isValidIsoDate(body.startDate)) {
    return jsonError("VALIDATION_ERROR", "تاریخ شروع هفته معتبر نیست.", 422);
  }

  const result = await saveWeekDraft(user.id, body.entries);
  if (!result.ok) return jsonError(result.code, result.messageFa, 422, result.details);

  const week = await getWeekPlan(
    user.id,
    body.startDate ?? body.entries[0]?.plannedDate ?? new Date().toISOString().slice(0, 10),
  );
  return Response.json({ ok: true, saved: result.value.saved, ...week }, { status: 201 });
}
