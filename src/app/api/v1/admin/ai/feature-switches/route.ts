import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { listAdminAiFeatureSwitches, setAdminAiFeatureSwitch } from "@/server/admin-ai-service";
import { AdminInputError } from "@/server/admin-users-service";

/**
 * GET /api/v1/admin/ai/feature-switches — per-feature kill switches (ai.manage)
 * POST /api/v1/admin/ai/feature-switches — { feature, enabled } toggle (ai.manage)
 */
export async function GET(_request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("ai.manage")) {
    return jsonError("FORBIDDEN", "برای مدیریت AI، مجوز لازم است.", 403);
  }
  const result = await listAdminAiFeatureSwitches();
  return NextResponse.json({ ok: true, switches: result.switches });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("ai.manage")) {
    return jsonError("FORBIDDEN", "برای مدیریت AI، مجوز لازم است.", 403);
  }

  const body = await request.json().catch(() => ({}));
  try {
    const result = await setAdminAiFeatureSwitch(String(body?.feature ?? ""), Boolean(body?.enabled), user.id);
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof AdminInputError) {
      return jsonError(e.code, e.message, 422);
    }
    throw e;
  }
}
