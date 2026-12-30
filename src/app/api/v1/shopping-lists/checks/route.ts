import { getCurrentUser } from "@/server/auth";
import { toggleShoppingCheck } from "@/server/shopping-list-service";
import { jsonError, readJsonBody } from "@/server/http";
import { isValidIsoDate } from "@/lib/meal-plan";

/**
 * POST /api/v1/shopping-lists/checks
 *
 * «تیک خرید» (P2-T04): tick a line off the list, or untick it.
 *
 * The tick belongs to ONE week's list — next week's list starts fresh,
 * because the list is built from that week's plan.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const body = await readJsonBody<{
    startDate?: string;
    foodItemId?: string;
    checked?: boolean;
  }>(request);
  if (!body) return jsonError("VALIDATION_ERROR", "بدنه درخواست نامعتبر است.", 422);
  if (!body.foodItemId) {
    return jsonError("VALIDATION_ERROR", "غذای فهرست انتخاب نشده است.", 422);
  }
  if (body.startDate && !isValidIsoDate(body.startDate)) {
    return jsonError("VALIDATION_ERROR", "تاریخ شروع هفته معتبر نیست.", 422);
  }

  const result = await toggleShoppingCheck(
    user.id,
    body.startDate ?? new Date().toISOString().slice(0, 10),
    body.foodItemId,
    body.checked !== false,
  );
  if (!result.ok) return jsonError(result.code, result.messageFa, 422, result.details);

  return Response.json({ ok: true, ...result.value });
}
