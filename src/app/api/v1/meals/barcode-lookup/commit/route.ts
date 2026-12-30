import { getCurrentUser } from "@/server/auth";
import { jsonError, readJsonBody } from "@/server/http";
import { commitBarcodeMeal } from "@/server/barcode-meal-service";

/**
 * POST /api/v1/meals/barcode-lookup/commit
 *
 * The user saw the label and confirmed → the meal is logged.
 *
 * The meal is stored with `source: "barcode"`. The nutrition is the
 * snapshot the meal pipeline computes from `food_nutrients` — the lookup
 * never carried a number into the log; it only showed the user the label.
 *
 * The amount is the number of PACKS the user ate (usually 1). The meal
 * pipeline scales the food's per-100 g nutrients by the pack's own weight,
 * so the logged numbers are the pack's numbers.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const body = await readJsonBody<{
    barcode?: string;
    quantity?: number;
    mealType?: string;
    loggedAt?: string;
    notes?: string | null;
  }>(request);
  if (!body) return jsonError("VALIDATION_ERROR", "بدنه درخواست نامعتبر است.", 422);

  const result = await commitBarcodeMeal(user.id, body);
  if (!result.ok) {
    const status =
      result.code === "BARCODE_NOT_FOUND"
        ? 404
        : result.code === "INVALID_BARCODE"
          ? 422
          : 422;
    return jsonError(result.code, result.messageFa, status, result.details);
  }

  return Response.json({ ok: true, meal: result.value }, { status: 201 });
}
