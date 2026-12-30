import { getCurrentUser } from "@/server/auth";
import { createUserFood, type UserFoodInput } from "@/server/meal-service";
import { jsonError, readJsonBody } from "@/server/http";

/**
 * POST /api/v1/foods
 * Create a food owned by the user (P1-T05: «ثبت غذای شخصی»).
 * User foods are stored separately from the reference database and are marked
 * "user_created" so their values are never confused with verified data.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const body = await readJsonBody<UserFoodInput>(request);
  if (!body) return jsonError("VALIDATION_ERROR", "بدنه درخواست نامعتبر است.", 422);

  const result = await createUserFood(user.id, body);
  if (!result.ok) return jsonError(result.code, result.messageFa, 422, result.details);
  return Response.json({ ok: true, food: result.value }, { status: 201 });
}
