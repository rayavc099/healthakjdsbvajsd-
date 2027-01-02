import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { deleteAdminPlan, getAdminPlan, updateAdminPlan } from "@/server/admin-plans-service";
import { AdminInputError } from "@/server/admin-users-service";

/**
 * GET /api/v1/admin/plans/{id} — one plan (plans.manage)
 * PATCH /api/v1/admin/plans/{id} — edit plan, limits and price (plans.manage, audited)
 * DELETE /api/v1/admin/plans/{id} — delete a plan with no active subscriptions (plans.manage, audited)
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("plans.manage")) {
    return jsonError("FORBIDDEN", "برای مدیریت پلن‌ها، مجوز لازم است.", 403);
  }
  const { id } = await params;
  const plan = await getAdminPlan(id);
  if (!plan) return jsonError("NOT_FOUND", "پلن يافت نشد.", 404);
  return NextResponse.json({ ok: true, plan });
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("plans.manage")) {
    return jsonError("FORBIDDEN", "برای مدیریت پلن‌ها، مجوز لازم است.", 403);
  }
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  try {
    const result = await updateAdminPlan(id, body ?? {}, user.id);
    if (!result) return jsonError("NOT_FOUND", "پلن يافت نشد.", 404);
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof AdminInputError) {
      return jsonError(e.code, e.message, 422);
    }
    throw e;
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("plans.manage")) {
    return jsonError("FORBIDDEN", "برای مدیریت پلن‌ها، مجوز لازم است.", 403);
  }
  const { id } = await params;
  try {
    const result = await deleteAdminPlan(id, user.id);
    if (!result) return jsonError("NOT_FOUND", "پلن يافت نشد.", 404);
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof AdminInputError) {
      return jsonError(e.code, e.message, 422);
    }
    throw e;
  }
}
