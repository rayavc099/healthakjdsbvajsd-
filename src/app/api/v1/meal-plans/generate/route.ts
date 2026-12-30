import { getCurrentUser } from "@/server/auth";
import { generateWeekDraft } from "@/server/meal-plan-service";
import { jsonError, readJsonBody } from "@/server/http";
import { isValidIsoDate } from "@/lib/meal-plan";

/**
 * POST /api/v1/meal-plans/generate
 *
 * A DRAFT week (P2-T03). The rules it respects are the user's own:
 *
 *   - the daily energy target from the STORED goal snapshot — when the user
 *     has no goal, the draft says so (`hasCalorieTarget: false`) and no
 *     number is invented;
 *   - the user's declared allergies — a draft never contains a recipe that
 *     carries one of them;
 *   - the cooking-time limit the user may set.
 *
 * The draft is NOT saved. It becomes the plan only when the user confirms
 * it, by posting the entries they accept to `POST /api/v1/meal-plans/week`.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const body = await readJsonBody<{ startDate?: string; maxMinutes?: number }>(request);
  if (!body) return jsonError("VALIDATION_ERROR", "بدنه درخواست نامعتبر است.", 422);
  if (body.startDate && !isValidIsoDate(body.startDate)) {
    return jsonError("VALIDATION_ERROR", "تاریخ شروع هفته معتبر نیست.", 422);
  }
  if (body.maxMinutes != null && (!Number.isFinite(body.maxMinutes) || body.maxMinutes < 0)) {
    return jsonError("VALIDATION_ERROR", "حداکثر زمان آشپزی باید عدد مثبت باشد.", 422);
  }

  const startDate = body.startDate ?? new Date().toISOString().slice(0, 10);
  const draft = await generateWeekDraft(user.id, startDate, {
    maxMinutes: body.maxMinutes ?? null,
  });

  return Response.json({ ok: true, isDraft: true, ...draft });
}
