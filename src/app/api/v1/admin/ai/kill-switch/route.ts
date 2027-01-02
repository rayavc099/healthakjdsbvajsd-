import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { setAdminAiKillSwitch } from "@/server/admin-ai-service";

/** POST /api/v1/admin/ai/kill-switch — { active: boolean } global kill switch (ai.manage) */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("ai.manage")) {
    return jsonError("FORBIDDEN", "برای مدیریت AI، مجوز لازم است.", 403);
  }

  const body = await request.json().catch(() => ({}));
  const result = await setAdminAiKillSwitch(Boolean(body?.active), user.id);
  return NextResponse.json(result);
}
