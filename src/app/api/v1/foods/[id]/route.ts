import { getCurrentUser } from "@/server/auth";
import { getFoodDetail } from "@/server/food-service";
import { jsonError } from "@/server/http";

/**
 * GET /api/v1/foods/{id}
 * Full food detail: nutrients per 100 g, per-food units, source, credibility.
 */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const { id } = await context.params;
  const food = await getFoodDetail(id, user.id);
  if (!food) return jsonError("NOT_FOUND", "غذا پیدا نشد.", 404);
  return Response.json({ ok: true, food });
}
