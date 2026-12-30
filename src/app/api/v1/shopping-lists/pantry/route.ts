import { getCurrentUser } from "@/server/auth";
import { getPantry, removePantryItem, setPantryItem } from "@/server/shopping-list-service";
import { jsonError, readJsonBody } from "@/server/http";

/**
 * GET    /api/v1/shopping-lists/pantry
 * POST   /api/v1/shopping-lists/pantry
 * DELETE /api/v1/shopping-lists/pantry
 *
 * «موجودی اعلامی کاربر» (P2-T04): what the user says they have at home.
 *
 * This is the user's OWN note about their kitchen. It is private to them,
 * it never enters the global reference food database, and it never changes a
 * recipe's nutrition — the shopping list simply subtracts it.
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const items = await getPantry(user.id);
  return Response.json({ ok: true, count: items.length, items });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const body = await readJsonBody<{ foodItemId?: string; amountGrams?: number }>(request);
  if (!body) return jsonError("VALIDATION_ERROR", "بدنه درخواست نامعتبر است.", 422);

  const result = await setPantryItem(
    user.id,
    body.foodItemId ?? "",
    body.amountGrams == null ? 0 : Number(body.amountGrams),
  );
  if (!result.ok) {
    const status = result.code === "NOT_FOUND" ? 404 : 422;
    return jsonError(result.code, result.messageFa, status, result.details);
  }
  return Response.json({ ok: true, item: result.value }, { status: 201 });
}

export async function DELETE(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const url = new URL(request.url);
  const foodItemId = url.searchParams.get("foodItemId") ?? "";
  if (!foodItemId) {
    return jsonError("VALIDATION_ERROR", "غذای موجودی انتخاب نشده است.", 422);
  }

  const result = await removePantryItem(user.id, foodItemId);
  if (!result.ok) return jsonError(result.code, result.messageFa, 422, result.details);
  return Response.json({ ok: true, ...result.value });
}
