import { getCurrentUser } from "@/server/auth";
import { getSwapCandidates, swapPlanEntry } from "@/server/meal-plan-service";
import { jsonError, readJsonBody } from "@/server/http";

/**
 * GET  /api/v1/meal-plans/entries/{id}/swap
 * POST /api/v1/meal-plans/entries/{id}/swap
 *
 * «جایگزینی غذای مشابه هم‌کالری» (P2-T03).
 *
 * The GET lists the recipes that can replace the planned one at about the
 * same cost. The POST makes the swap.
 *
 * The candidates never carry one of the user's declared allergens, and the
 * POST refuses a swap that would introduce one — so the plan cannot quietly
 * give the user a dish they cannot eat.
 */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const { id } = await context.params;
  const result = await getSwapCandidates(user.id, id);
  if (!result.ok) {
    const status = result.code === "NOT_FOUND" ? 404 : 422;
    return jsonError(result.code, result.messageFa, status, result.details);
  }
  return Response.json({ ok: true, ...result.value });
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const { id } = await context.params;
  const body = await readJsonBody<{ recipeId?: string }>(request);
  if (!body) return jsonError("VALIDATION_ERROR", "بدنه درخواست نامعتبر است.", 422);
  if (!body.recipeId) {
    return jsonError("VALIDATION_ERROR", "رسپی جایگزین نامعتبر است.", 422);
  }

  const result = await swapPlanEntry(user.id, id, body.recipeId);
  if (!result.ok) {
    const status = result.code === "NOT_FOUND" ? 404 : 422;
    return jsonError(result.code, result.messageFa, status, result.details);
  }
  return Response.json({ ok: true, entry: result.value });
}
