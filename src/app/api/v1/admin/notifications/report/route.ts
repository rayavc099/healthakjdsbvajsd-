import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { getAdminNotificationReport } from "@/server/admin-home-service";

/** GET /api/v1/admin/notifications/report — delivery report (notifications.manage) */
export async function GET(_request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("notifications.manage")) {
    return jsonError("FORBIDDEN", "برای ارسال اعلان، مجوز لازم است.", 403);
  }
  const result = await getAdminNotificationReport();
  return NextResponse.json(result);
}
