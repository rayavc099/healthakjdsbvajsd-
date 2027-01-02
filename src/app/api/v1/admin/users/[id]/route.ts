import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { AdminInputError, getAdminUser, setAdminUserStatus } from "@/server/admin-users-service";

/**
 * GET /api/v1/admin/users/{id}
 * PATCH /api/v1/admin/users/{id} — { status: "active"|"suspended", reason? }
 *
 * GET returns the admin-facing user row (no health data, users.view).
 * PATCH activates or suspends (suspension requires a reason, users.manage);
 * both are audited.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("users.view")) {
    return jsonError("FORBIDDEN", "برای مشاهده کاربر، مجوز لازم است.", 403);
  }

  const { id } = await params;
  const target = await getAdminUser(id);
  if (!target) return jsonError("NOT_FOUND", "کاربر یافت نشد.", 404);
  return NextResponse.json({ ok: true, user: target });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("users.manage")) {
    return jsonError("FORBIDDEN", "برای تغییر وضعیت کاربر، مجوز لازم است.", 403);
  }

  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  try {
    const result = await setAdminUserStatus(
      id,
      { status: body?.status, reason: body?.reason ?? null },
      user.id,
    );
    if (!result) return jsonError("NOT_FOUND", "کاربر یافت نشد.", 404);
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof AdminInputError) {
      return jsonError(e.code, e.message, 422);
    }
    throw e;
  }
}
