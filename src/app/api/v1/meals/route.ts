import { getCurrentUser } from "@/server/auth";
import { createMeal, getMealsByDay } from "@/server/meal-service";
import { jsonError, readJsonBody } from "@/server/http";
import { todayInTimeZone } from "@/lib/meal";

/**
 * GET /api/v1/meals?date=YYYY-MM-DD
 * Meals of one day (the user's own timezone).
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const url = new URL(request.url);
  const date = url.searchParams.get("date") ?? todayInTimeZone(user.timezone ?? "Asia/Tehran");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return jsonError("VALIDATION_ERROR", "قالب تاریخ باید YYYY-MM-DD باشد.", 422);
  }
  const meals = await getMealsByDay(user.id, date, user.timezone ?? "Asia/Tehran");
  const totals = meals.reduce(
    (acc, meal) => ({
      kcal: acc.kcal + meal.totals.kcal,
      proteinG: acc.proteinG + meal.totals.proteinG,
      carbsG: acc.carbsG + meal.totals.carbsG,
      fatG: acc.fatG + meal.totals.fatG,
      fiberG: acc.fiberG + meal.totals.fiberG,
    }),
    { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 },
  );
  return Response.json({ ok: true, date, count: meals.length, meals, totals });
}

/**
 * POST /api/v1/meals
 * Log a meal. kcal/macros are NOT accepted from the client — the server
 * recomputes them from the reference DB (spec 14.5).
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const body = await readJsonBody<Record<string, unknown>>(request);
  if (!body) return jsonError("VALIDATION_ERROR", "بدنه درخواست نامعتبر است.", 422);

  const result = await createMeal(user.id, body as never);
  if (!result.ok) {
    const status = result.code === "FOOD_NOT_FOUND" ? 404 : 422;
    return jsonError(result.code, result.messageFa, status, result.details);
  }
  return Response.json({ ok: true, meal: result.value }, { status: 201 });
}
