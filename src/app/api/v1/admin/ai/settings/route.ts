import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { getAdminAiSettings, updateAdminAiSettings } from "@/server/admin-ai-service";

/**
 * GET /api/v1/admin/ai/settings — gateway config (provider, models, base URL,
 * global kill switch) WITHOUT any API key (ai.manage)
 * PATCH /api/v1/admin/ai/settings — update config (ai.manage)
 */
export async function GET(_request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("ai.manage")) {
    return jsonError("FORBIDDEN", "برای مدیریت AI، مجوز لازم است.", 403);
  }
  const result = await getAdminAiSettings();
  return NextResponse.json({ ok: true, settings: result.settings });
}

export async function PATCH(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("ai.manage")) {
    return jsonError("FORBIDDEN", "برای مدیریت AI، مجوز لازم است.", 403);
  }

  const body = await request.json().catch(() => ({}));
  const result = await updateAdminAiSettings(body ?? {}, user.id);
  return NextResponse.json(result);
}
