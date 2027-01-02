import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { createAdminPlan, listAdminPlans } from "@/server/admin-plans-service";
import { AdminInputError } from "@/server/admin-users-service";

/**
 * GET /api/v1/admin/plans — subscription plans (plans.manage)
 * POST /api/v1/admin/plans — create a plan with limits + price (plans.manage, audited)
 */
export async function GET(_request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("plans.manage")) {
    return jsonError("FORBIDDEN", "برای مدیریت پلن‌ها، مجوز لازم است.", 403);
  }
  const result = await listAdminPlans();
  return NextResponse.json({ ok: true, plans: result.plans });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("plans.manage")) {
    return jsonError("FORBIDDEN", "برای مدیریت پلن‌ها، مجوز لازم است.", 403);
  }

  const body = await request.json().catch(() => ({}));
  try {
    const result = await createAdminPlan(body ?? {}, user.id);
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    if (e instanceof AdminInputError) {
      return jsonError(e.code, e.message, 422);
    }
    throw e;
  }
}
