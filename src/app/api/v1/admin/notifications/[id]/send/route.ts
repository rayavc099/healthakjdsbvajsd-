import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { sendAdminNotificationNow } from "@/server/admin-home-service";

/** POST /api/v1/admin/notifications/{id}/send — dispatch now (notifications.manage, audited) */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("notifications.manage")) {
    return jsonError("FORBIDDEN", "برای ارسال اعلان، مجوز لازم است.", 403);
  }
  const { id } = await params;
  const result = await sendAdminNotificationNow(id, user.id);
  if (!result) return jsonError("NOT_FOUND", "اعلان يافت نشد.", 404);
  return NextResponse.json(result);
}
