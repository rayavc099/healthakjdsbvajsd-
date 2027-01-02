import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { getAdminRecipe, updateAdminRecipe } from "@/server/admin-content-service";
import { AdminInputError } from "@/server/admin-users-service";

/**
 * GET /api/v1/admin/recipes/{id} — full detail with computed nutrition (recipes.edit)
 * PATCH /api/v1/admin/recipes/{id} — update (recipes.edit)
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("recipes.edit")) {
    return jsonError("FORBIDDEN", "برای مشاهده رسپی، مجوز لازم است.", 403);
  }

  const { id } = await params;
  const recipe = await getAdminRecipe(id);
  if (!recipe) return jsonError("NOT_FOUND", "رسپی یافت نشد.", 404);
  return NextResponse.json({ ok: true, recipe });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("recipes.edit")) {
    return jsonError("FORBIDDEN", "برای ویرایش رسپی، مجوز لازم است.", 403);
  }

  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  try {
    const result = await updateAdminRecipe(id, body ?? {}, user.id);
    if (!result) return jsonError("NOT_FOUND", "رسپی یافت نشد.", 404);
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof AdminInputError) {
      return jsonError(e.code, e.message, 422);
    }
    throw e;
  }
}
