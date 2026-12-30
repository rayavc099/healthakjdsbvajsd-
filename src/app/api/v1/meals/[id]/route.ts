import { getCurrentUser } from "@/server/auth";
import { deleteMeal, updateMeal } from "@/server/meal-service";
import { jsonError, readJsonBody } from "@/server/http";

/** PATCH /api/v1/meals/{id} — edit a logged meal (numbers recomputed server-side). */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const { id } = await context.params;
  const body = await readJsonBody<Record<string, unknown>>(request);
  if (!body) return jsonError("VALIDATION_ERROR", "بدنه درخواست نامعتبر است.", 422);

  const result = await updateMeal(user.id, id, body as never);
  if (!result.ok) {
    const status = result.code === "FOOD_NOT_FOUND" ? 404 : result.code === "NOT_FOUND" ? 404 : 422;
    return jsonError(result.code, result.messageFa, status, result.details);
  }
  return Response.json({ ok: true, meal: result.value });
}

/** DELETE /api/v1/meals/{id} */
export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const { id } = await context.params;
  const result = await deleteMeal(user.id, id);
  if (!result.ok) return jsonError(result.code, result.messageFa, 404);
  return Response.json({ ok: true, id: result.value.id });
}
