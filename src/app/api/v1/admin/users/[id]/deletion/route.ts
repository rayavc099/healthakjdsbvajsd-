import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { deleteUserAccount, requestUserDeletion } from "@/server/admin-users-service";

/**
 * POST /api/v1/admin/users/{id}/deletion — { confirmPermanent?, reason? }
 *
 * Flags a deletion request (soft) by default. With confirmPermanent: true
 * the account and ALL of its data are hard-deleted (users.manage); the
 * action is audited before deletion.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("users.manage")) {
    return jsonError("FORBIDDEN", "برای حذف کاربر، مجوز لازم است.", 403);
  }

  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  if (body?.confirmPermanent === true) {
    const result = await deleteUserAccount(id, user.id);
    if (!result) return jsonError("NOT_FOUND", "کاربر یافت نشد.", 404);
    return NextResponse.json(result);
  }

  const reason = String(body?.reason ?? "درخواست حذف از پنل ادمین");
  const result = await requestUserDeletion(id, reason, user.id);
  if (!result) return jsonError("NOT_FOUND", "کاربر یافت نشد.", 404);
  return NextResponse.json(result);
}
