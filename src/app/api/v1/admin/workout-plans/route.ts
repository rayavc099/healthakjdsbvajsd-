import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { createAdminWorkoutPlan, listAdminWorkoutPlans } from "@/server/admin-content-service";
import { AdminInputError } from "@/server/admin-users-service";

/**
 * GET /api/v1/admin/workout-plans — template list (exercises.edit)
 * POST /api/v1/admin/workout-plans — create template (exercises.edit)
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("exercises.edit")) {
    return jsonError("FORBIDDEN", "برای مشاهده برنامه‌ها، مجوز لازم است.", 403);
  }

  const url = new URL(request.url);
  const result = await listAdminWorkoutPlans({
    includeInactive: url.searchParams.get("includeInactive") === "true",
    limit: url.searchParams.get("limit") ? Number(url.searchParams.get("limit")) : undefined,
    offset: url.searchParams.get("offset") ? Number(url.searchParams.get("offset")) : undefined,
  });
  return NextResponse.json({ ok: true, plans: result.plans, total: result.total });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("exercises.edit")) {
    return jsonError("FORBIDDEN", "برای افزودن برنامه، مجوز لازم است.", 403);
  }

  const body = await request.json().catch(() => ({}));
  try {
    const result = await createAdminWorkoutPlan(body ?? {}, user.id);
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    if (e instanceof AdminInputError) {
      return jsonError(e.code, e.message, 422);
    }
    throw e;
  }
}
