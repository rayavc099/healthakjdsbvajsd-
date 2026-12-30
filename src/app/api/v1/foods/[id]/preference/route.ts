import { getCurrentUser } from "@/server/auth";
import { setUserPreferredUnit } from "@/server/food-service";
import { jsonError, readJsonBody } from "@/server/http";

/**
 * PUT /api/v1/foods/{id}/preference
 * Saves the unit the user picked for this food (P1-T04: «واحد انتخابی کاربر»).
 * The unit MUST be one of the food's own portions (spec 5.4) — otherwise the
 * conversion would use a density that does not belong to this food.
 */
export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const { id } = await context.params;
  const body = await readJsonBody<{ unit?: unknown }>(request);
  if (!body || typeof body.unit !== "string" || !body.unit.trim()) {
    return jsonError("VALIDATION_ERROR", "واحد را انتخاب کنید.", 422);
  }

  const result = await setUserPreferredUnit(user.id, id, body.unit.trim());
  if (!result.ok) {
    if (result.reason === "NOT_FOUND") return jsonError("NOT_FOUND", "غذا پیدا نشد.", 404);
    return jsonError(
      "UNIT_NOT_ALLOWED",
      "این واحد برای این غذا تعریف نشده است؛ واحدها مخصوص هر غذا هستند.",
      422,
    );
  }
  return Response.json({ ok: true, foodItemId: id, unit: result.unit });
}
