import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";

/**
 * GET /api/v1/admin/me
 *
 * The current session's admin identity: roles and the full permission
 * matrix. 403 when the session holds no admin role.
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const admin = await getAdminContext(user.id);
  if (!admin) {
    return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  }
  return NextResponse.json({
    ok: true,
    user: { id: admin.userId, displayName: admin.displayName, email: admin.email },
    admin,
  });
}
