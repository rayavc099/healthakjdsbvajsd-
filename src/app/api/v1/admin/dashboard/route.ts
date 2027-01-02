import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { buildAdminDashboard } from "@/server/admin-dashboard";

/**
 * GET /api/v1/admin/dashboard
 *
 * P6-T01 — read-only system overview: user counts and DAU/MAU, AI
 * consumption and cost over 30 days, and error counts. Requires the
 * `analytics.view` permission.
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const admin = await getAdminContext(user.id);
  if (!admin) {
    return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  }
  if (!admin.permissions.includes("analytics.view")) {
    return jsonError("FORBIDDEN", "برای مشاهده داشبورد، permission لازم است.", 403);
  }

  const dashboard = await buildAdminDashboard(user.timezone ?? "Asia/Tehran");
  return NextResponse.json({ ok: true, dashboard });
}
