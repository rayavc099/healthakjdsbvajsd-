import { getCurrentUser } from "@/server/auth";
import { jsonError, readJsonBody } from "@/server/http";
import { commitPhotoMeal } from "@/server/photo-analysis-service";
import type { PhotoCorrection } from "@/lib/photo-analysis";

/**
 * POST /api/v1/meals/analyze-image/commit
 *
 * The user confirmed the corrected list → the meal is logged.
 *
 * The meal is stored with `source: "photo"` and the photo is attached to
 * it. The nutrition is the snapshot the meal pipeline computes from
 * `food_nutrients` — the proposal never carried a number.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const body = await readJsonBody<{
    photoId?: string | null;
    mealType?: string;
    loggedAt?: string;
    notes?: string | null;
    items?: PhotoCorrection[];
  }>(request);
  if (!body) return jsonError("VALIDATION_ERROR", "بدنه درخواست نامعتبر است.", 422);

  const result = await commitPhotoMeal(user.id, body);
  if (!result.ok) {
    const status = result.code === "NOT_FOUND" ? 404 : 422;
    return jsonError(result.code, result.messageFa, status, result.details);
  }

  return Response.json({ ok: true, meal: result.value }, { status: 201 });
}
