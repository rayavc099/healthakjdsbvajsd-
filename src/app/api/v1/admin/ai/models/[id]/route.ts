import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { deleteAdminAiModel, updateAdminAiModel } from "@/server/admin-ai-service";
import { AdminInputError } from "@/server/admin-users-service";

/**
 * PATCH /api/v1/admin/ai/models/{id} — update (ai.manage)
 * DELETE /api/v1/admin/ai/models/{id} — remove (ai.manage)
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("ai.manage")) {
    return jsonError("FORBIDDEN", "برای مدیریت AI، مجوز لازم است.", 403);
  }

  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  try {
    const result = await updateAdminAiModel(id, body ?? {}, user.id);
    if (!result) return jsonError("NOT_FOUND", "مدل یافت نشد.", 404);
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof AdminInputError) {
      return jsonError(e.code, e.message, 422);
    }
    throw e;
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("ai.manage")) {
    return jsonError("FORBIDDEN", "برای مدیریت AI، مجوز لازم است.", 403);
  }

  const { id } = await params;
  const result = await deleteAdminAiModel(id, user.id);
  if (!result) return jsonError("NOT_FOUND", "مدل یافت نشد.", 404);
  return NextResponse.json(result);
}
