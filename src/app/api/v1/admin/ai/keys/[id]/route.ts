import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { deleteAdminAiApiKey, rotateAdminAiApiKey } from "@/server/admin-ai-service";
import { AdminInputError } from "@/server/admin-users-service";

/**
 * POST /api/v1/admin/ai/keys/{id} — { apiKey } rotate (ai.keys.manage)
 * DELETE /api/v1/admin/ai/keys/{id} — remove from vault (ai.keys.manage)
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("ai.keys.manage")) {
    return jsonError("FORBIDDEN", "برای مدیریت کلیدهای API، مجوز لازم است.", 403);
  }

  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  try {
    const result = await rotateAdminAiApiKey(id, { apiKey: String(body?.apiKey ?? "") }, user.id);
    if (!result) return jsonError("NOT_FOUND", "کلید یافت نشد.", 404);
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
  if (!admin.permissions.includes("ai.keys.manage")) {
    return jsonError("FORBIDDEN", "برای مدیریت کلیدهای API، مجوز لازم است.", 403);
  }

  const { id } = await params;
  const result = await deleteAdminAiApiKey(id, user.id);
  if (!result) return jsonError("NOT_FOUND", "کلید یافت نشد.", 404);
  return NextResponse.json(result);
}
