import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { deleteAdminContentCategory, updateAdminContentCategory } from "@/server/admin-home-service";
import { AdminInputError } from "@/server/admin-users-service";

/**
 * PATCH /api/v1/admin/home/categories/{id} — edit category (content.manage, audited)
 * DELETE /api/v1/admin/home/categories/{id} — delete category (content.manage, audited)
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("content.manage")) {
    return jsonError("FORBIDDEN", "برای مدیریت محتوا، مجوز لازم است.", 403);
  }
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  try {
    const result = await updateAdminContentCategory(id, body ?? {}, user.id);
    if (!result) return jsonError("NOT_FOUND", "دسته يافت نشد.", 404);
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof AdminInputError) {
      return jsonError(e.code, e.message, 422);
    }
    throw e;
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("content.manage")) {
    return jsonError("FORBIDDEN", "برای مدیریت محتوا، مجوز لازم است.", 403);
  }
  const { id } = await params;
  const result = await deleteAdminContentCategory(id, user.id);
  if (!result) return jsonError("NOT_FOUND", "دسته يافت نشد.", 404);
  return NextResponse.json(result);
}
