import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { adminTestAiConnection } from "@/server/admin-ai-service";

/** POST /api/v1/admin/ai/test-connection — probe the configured provider (ai.manage) */
export async function POST(_request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("ai.manage")) {
    return jsonError("FORBIDDEN", "برای مدیریت AI، مجوز لازم است.", 403);
  }

  const result = await adminTestAiConnection(user.id);
  return NextResponse.json({ ok: true, result });
}
