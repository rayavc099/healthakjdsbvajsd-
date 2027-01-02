import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { listAdminUsers } from "@/server/admin-users-service";

/**
 * GET /api/v1/admin/users?search=&plan=&status=&limit=&offset=
 *
 * P6-T02 — user list with search and filters (plan, status). Deleted users
 * are never listed. Requires the `users.view` permission.
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("users.view")) {
    return jsonError("FORBIDDEN", "برای مشاهده فهرست کاربران، مجوز لازم است.", 403);
  }

  const url = new URL(request.url);
  const result = await listAdminUsers({
    search: url.searchParams.get("search") ?? null,
    plan: url.searchParams.get("plan") ?? null,
    status: url.searchParams.get("status") ?? null,
    limit: url.searchParams.get("limit") ? Number(url.searchParams.get("limit")) : undefined,
    offset: url.searchParams.get("offset") ? Number(url.searchParams.get("offset")) : undefined,
  });
  return NextResponse.json({ ok: true, users: result.users, total: result.total });
}
