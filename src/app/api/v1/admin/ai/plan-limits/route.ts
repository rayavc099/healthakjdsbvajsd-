import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { listAdminAiPlanLimits, upsertAdminAiPlanLimit } from "@/server/admin-ai-service";
import { AdminInputError } from "@/server/admin-users-service";

/**
 * GET /api/v1/admin/ai/plan-limits — per-plan AI spend caps (ai.manage)
 * PUT /api/v1/admin/ai/plan-limits — { planKey, dailyCostCapMicroUsd,
 * monthlyCostCapMicroUsd } create/update one cap (ai.manage)
 */
export async function GET(_request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("ai.manage")) {
    return jsonError("FORBIDDEN", "برای مدیریت AI، مجوز لازم است.", 403);
  }
  const result = await listAdminAiPlanLimits();
  return NextResponse.json({ ok: true, limits: result.limits });
}

export async function PUT(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("ai.manage")) {
    return jsonError("FORBIDDEN", "برای مدیریت AI، مجوز لازم است.", 403);
  }

  const body = await request.json().catch(() => ({}));
  try {
    const result = await upsertAdminAiPlanLimit(String(body?.planKey ?? ""), body ?? {}, user.id);
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof AdminInputError) {
      return jsonError(e.code, e.message, 422);
    }
    throw e;
  }
}
