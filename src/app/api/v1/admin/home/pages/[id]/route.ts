import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { deleteAdminContentPage, getAdminContentPage, updateAdminContentPage } from "@/server/admin-home-service";
import { AdminInputError } from "@/server/admin-users-service";

/**
 * GET /api/v1/admin/home/pages/{id} — one page (content.manage)
 * PATCH /api/v1/admin/home/pages/{id} — edit page (content.manage, audited)
 * DELETE /api/v1/admin/home/pages/{id} — delete page (content.manage, audited)
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("content.manage")) {
    return jsonError("FORBIDDEN", "برای مدیریت محتوا، مجوز لازم است.", 403);
  }
  const { id } = await params;
  const page = await getAdminContentPage(id);
  if (!page) return jsonError("NOT_FOUND", "صفحه يافت نشد.", 404);
  return NextResponse.json({ ok: true, page });
}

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
    const result = await updateAdminContentPage(id, body ?? {}, user.id);
    if (!result) return jsonError("NOT_FOUND", "صفحه يافت نشد.", 404);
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
  const result = await deleteAdminContentPage(id, user.id);
  if (!result) return jsonError("NOT_FOUND", "صفحه يافت نشد.", 404);
  return NextResponse.json(result);
}
