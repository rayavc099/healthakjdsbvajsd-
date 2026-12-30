import { getCurrentUser } from "@/server/auth";
import { logRecipeAsMeal } from "@/server/recipe-service";
import { jsonError, readJsonBody } from "@/server/http";

/**
 * POST /api/v1/recipes/{id}/log
 * «ثبت به‌عنوان وعده» (P2-T02).
 *
 * The client says WHICH recipe, WHICH meal slot and HOW MANY servings. The
 * grams come from the recipe and the nutrition is computed by the server from
 * `food_nutrients` — the client never sends a number, so a recipe's kcal can
 * never be forged here.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const { id } = await context.params;
  const body = await readJsonBody<{
    mealType?: string;
    servings?: number;
    loggedAt?: string;
    notes?: string;
  }>(request);
  if (!body) return jsonError("VALIDATION_ERROR", "بدنه درخواست نامعتبر است.", 422);

  const result = await logRecipeAsMeal(user.id, id, {
    mealType: body.mealType ?? "",
    servings: body.servings == null ? 1 : Number(body.servings),
    loggedAt: body.loggedAt ?? null,
    notes: body.notes ?? null,
  });

  if (!result.ok) {
    const status = result.code === "NOT_FOUND" ? 404 : 422;
    return jsonError(result.code, result.messageFa, status, result.details);
  }

  return Response.json({ ok: true, meal: result.value }, { status: 201 });
}
