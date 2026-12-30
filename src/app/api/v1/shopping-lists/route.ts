import { getCurrentUser } from "@/server/auth";
import { getShoppingList } from "@/server/shopping-list-service";
import { jsonError } from "@/server/http";
import { isValidIsoDate } from "@/lib/meal-plan";

/**
 * GET /api/v1/shopping-lists?startDate=YYYY-MM-DD
 *
 * The smart shopping list of a week (P2-T04).
 *
 * The list is built from the week's plan: the ingredients of every planned
 * recipe, scaled to the planned servings, MERGED into one line per food,
 * grouped by category in shopping order, with the user's declared pantry
 * subtracted.
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const url = new URL(request.url);
  const raw = url.searchParams.get("startDate");
  if (raw && !isValidIsoDate(raw)) {
    return jsonError("VALIDATION_ERROR", "تاریخ شروع هفته معتبر نیست.", 422);
  }
  const startDate = raw ?? new Date().toISOString().slice(0, 10);

  const list = await getShoppingList(user.id, startDate);
  return Response.json({ ok: true, ...list });
}
