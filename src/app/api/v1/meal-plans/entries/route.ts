import { getCurrentUser } from "@/server/auth";
import { addRecipeToPlan, getPlanEntriesForDate, removePlanEntry } from "@/server/meal-plan-service";
import { jsonError, readJsonBody } from "@/server/http";

/**
 * GET  /api/v1/meal-plans/entries?date=YYYY-MM-DD
 * POST /api/v1/meal-plans/entries
 * DELETE /api/v1/meal-plans/entries?id=...
 *
 * «افزودن به برنامه» (P2-T02). The plan is a plan: it says what the user
 * intends to eat, and a real meal always replaces it (spec 6.3). The full
 * weekly Jalali plan comes with P2-T03; this is the part the recipe card
 * needs — one day, one meal slot.
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const url = new URL(request.url);
  const date = url.searchParams.get("date") ?? "";
  const entries = await getPlanEntriesForDate(user.id, date);
  return Response.json({ ok: true, date, count: entries.length, entries });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const body = await readJsonBody<{
    plannedDate?: string;
    mealType?: string;
    recipeId?: string;
    servings?: number;
  }>(request);
  if (!body) return jsonError("VALIDATION_ERROR", "بدنه درخواست نامعتبر است.", 422);

  const result = await addRecipeToPlan(user.id, {
    plannedDate: body.plannedDate ?? "",
    mealType: body.mealType ?? "",
    recipeId: body.recipeId ?? "",
    servings: body.servings == null ? 1 : Number(body.servings),
  });

  if (!result.ok) {
    const status = result.code === "NOT_FOUND" ? 404 : 422;
    return jsonError(result.code, result.messageFa, status, result.details);
  }
  return Response.json({ ok: true, entry: result.value }, { status: 201 });
}

export async function DELETE(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const url = new URL(request.url);
  const id = url.searchParams.get("id") ?? "";
  const result = await removePlanEntry(user.id, id);
  if (!result.ok) return jsonError(result.code, result.messageFa, 404);
  return Response.json({ ok: true, id: result.value.id });
}
