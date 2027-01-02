import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { getAdminUser, getAdminUserHealthData } from "@/server/admin-users-service";

/**
 * GET /api/v1/admin/users/{id}/health
 *
 * The ONLY admin health-data access point. Requires users.manage and writes
 * an audit entry for every read (spec: health data only for authorized
 * roles + audited access).
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("users.manage")) {
    return jsonError("FORBIDDEN", "برای دسترسی به داده سلامت، مجوز لازم است.", 403);
  }

  const { id } = await params;
  const target = await getAdminUser(id);
  if (!target) return jsonError("NOT_FOUND", "کاربر یافت نشد.", 404);

  const health = await getAdminUserHealthData(id, user.id);
  return NextResponse.json({ ok: true, user: { id: target.id, displayName: target.displayName }, health });
}
