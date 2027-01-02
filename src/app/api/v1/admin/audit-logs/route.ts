import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { listAuditLogs } from "@/server/admin-audit";

/**
 * GET /api/v1/admin/audit-logs?limit=&action=&actorUserId=
 *
 * Recent audit entries, newest first. Requires the `security.audit.view`
 * permission; detail (before/after JSON, IP hash) is only visible to it.
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const admin = await getAdminContext(user.id);
  if (!admin) {
    return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  }
  if (!admin.permissions.includes("security.audit.view")) {
    return jsonError("FORBIDDEN", "برای مشاهده لاگ ممیزی، permission لازم است.", 403);
  }

  const url = new URL(request.url);
  const logs = await listAuditLogs(admin.permissions, {
    limit: url.searchParams.get("limit") ? Number(url.searchParams.get("limit")) : undefined,
    action: url.searchParams.get("action") ?? undefined,
    actorUserId: url.searchParams.get("actorUserId") ?? undefined,
  });
  return NextResponse.json({ ok: true, logs, count: logs.length });
}
