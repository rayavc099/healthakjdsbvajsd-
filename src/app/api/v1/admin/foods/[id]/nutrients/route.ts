import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { replaceAdminFoodNutrients } from "@/server/admin-food-service";
import { AdminInputError } from "@/server/admin-users-service";

/**
 * PUT /api/v1/admin/foods/{id}/nutrients — { nutrients: { key: amount } }
 *
 * Bulk replace of a food's per-100g nutrients (foods.edit, audited).
 */
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("foods.edit")) {
    return jsonError("FORBIDDEN", "برای ویرایش مواد مغذی، مجوز لازم است.", 403);
  }

  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  try {
    const result = await replaceAdminFoodNutrients(id, body?.nutrients ?? {}, user.id);
    if (!result) return jsonError("NOT_FOUND", "غذا یافت نشد.", 404);
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof AdminInputError) {
      return jsonError(e.code, e.message, 422);
    }
    throw e;
  }
}
