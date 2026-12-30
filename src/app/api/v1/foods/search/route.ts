import { getCurrentUser } from "@/server/auth";
import { searchFoods } from "@/server/food-service";
import { jsonError } from "@/server/http";

/**
 * GET /api/v1/foods/search?q=...&category=...&limit=...&offset=...
 * Persian food search over names + synonyms (P1-T04).
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const url = new URL(request.url);
  const query = (url.searchParams.get("q") ?? "").trim();
  if (!query) return jsonError("VALIDATION_ERROR", "عبارت جست‌وجو را وارد کنید.", 422);

  const limitRaw = url.searchParams.get("limit");
  const offsetRaw = url.searchParams.get("offset");
  const limit = limitRaw == null ? undefined : Number(limitRaw);
  const offset = offsetRaw == null ? undefined : Number(offsetRaw);
  if ((limit != null && !Number.isInteger(limit)) || (offset != null && !Number.isInteger(offset))) {
    return jsonError("VALIDATION_ERROR", "حدود و آفست باید عدد صحیح باشند.", 422);
  }

  const items = await searchFoods({
    query,
    category: url.searchParams.get("category"),
    limit,
    offset,
    userId: user.id,
  });
  return Response.json({ ok: true, query, count: items.length, items });
}
