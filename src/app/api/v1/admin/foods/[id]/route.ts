import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { getAdminFood, updateAdminFood } from "@/server/admin-food-service";
import { AdminInputError } from "@/server/admin-users-service";

/**
 * GET /api/v1/admin/foods/{id} — full detail (foods.view)
 * PATCH /api/v1/admin/foods/{id} — update fields (foods.edit)
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("foods.view")) {
    return jsonError("FORBIDDEN", "برای مشاهده غذا، مجوز لازم است.", 403);
  }

  const { id } = await params;
  const food = await getAdminFood(id);
  if (!food) return jsonError("NOT_FOUND", "غذا یافت نشد.", 404);
  return NextResponse.json({ ok: true, food });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("foods.edit")) {
    return jsonError("FORBIDDEN", "برای ویرایش غذا، مجوز لازم است.", 403);
  }

  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  try {
    const result = await updateAdminFood(id, body ?? {}, user.id);
    if (!result) return jsonError("NOT_FOUND", "غذا یافت نشد.", 404);
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof AdminInputError) {
      return jsonError(e.code, e.message, 422);
    }
    throw e;
  }
}
