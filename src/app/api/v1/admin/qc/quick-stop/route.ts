import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { setQcCapabilityQuickStop, setQcGlobalQuickStop } from "@/server/admin-qc-service";
import { AdminInputError } from "@/server/admin-users-service";

/**
 * POST /api/v1/admin/qc/quick-stop — { feature?, active }
 *
 * The QC quick stop: `active: true` stops a problematic capability
 * (feature-level kill switch) or the whole gateway when `feature` is
 * omitted (global kill switch). Requires qc.view + ai.manage.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("qc.view") || !admin.permissions.includes("ai.manage")) {
    return jsonError("FORBIDDEN", "برای توقف سریع، مجوز لازم است.", 403);
  }

  const body = await request.json().catch(() => ({}));
  const active = Boolean(body?.active);
  const feature = typeof body?.feature === "string" ? body.feature : null;
  try {
    const result = feature
      ? await setQcCapabilityQuickStop(feature, active, user.id)
      : await setQcGlobalQuickStop(active, user.id);
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof AdminInputError) {
      return jsonError(e.code, e.message, 422);
    }
    throw e;
  }
}
