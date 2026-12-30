import { getCurrentUser } from "@/server/auth";
import { copyMeals } from "@/server/meal-service";
import { jsonError, readJsonBody } from "@/server/http";

/**
 * POST /api/v1/meals/copy  { from: "YYYY-MM-DD", to: "YYYY-MM-DD" }
 * Copies one day's meals to another day ("copy yesterday").
 * Nutrition is recomputed from the reference DB, so the copy stays accurate.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const body = await readJsonBody<{ from?: unknown; to?: unknown }>(request);
  const from = typeof body?.from === "string" ? body.from : "";
  const to = typeof body?.to === "string" ? body.to : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    return jsonError("VALIDATION_ERROR", "قالب تاریخ باید YYYY-MM-DD باشد.", 422);
  }

  const result = await copyMeals(user.id, from, to, user.timezone ?? "Asia/Tehran");
  if (!result.ok) return jsonError(result.code, result.messageFa, 404);
  return Response.json({ ok: true, ...result.value });
}
