import { getCurrentUser } from "@/server/auth";
import { updatePlanEntryServings } from "@/server/meal-plan-service";
import { jsonError, readJsonBody } from "@/server/http";

/**
 * PATCH /api/v1/meal-plans/entries/{id}
 *
 * «تغییر تعداد پرس» (P2-T03): how many servings of the recipe the user
 * plans to eat. The kcal snapshot is refreshed from the reference foods, so
 * the plan shows the true cost of the new serving count.
 */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const { id } = await context.params;
  const body = await readJsonBody<{ servings?: number }>(request);
  if (!body) return jsonError("VALIDATION_ERROR", "بدنه درخواست نامعتبر است.", 422);
  if (body.servings == null) {
    return jsonError("VALIDATION_ERROR", "تعداد پرس نامعتبر است.", 422);
  }

  const result = await updatePlanEntryServings(user.id, id, Number(body.servings));
  if (!result.ok) {
    const status = result.code === "NOT_FOUND" ? 404 : 422;
    return jsonError(result.code, result.messageFa, status, result.details);
  }
  return Response.json({ ok: true, entry: result.value });
}
