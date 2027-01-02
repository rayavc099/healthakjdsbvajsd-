import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { getAdminAiUsageReport } from "@/server/admin-ai-service";

/**
 * GET /api/v1/admin/ai/usage?feature=&provider=&status=&from=&to=&limit=&offset=
 *
 * AI usage/cost/error report from ai_usage_logs (ai.manage).
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("ai.manage")) {
    return jsonError("FORBIDDEN", "برای مدیریت AI، مجوز لازم است.", 403);
  }

  const url = new URL(request.url);
  const result = await getAdminAiUsageReport({
    feature: url.searchParams.get("feature") ?? null,
    provider: url.searchParams.get("provider") ?? null,
    status: url.searchParams.get("status") ?? null,
    from: url.searchParams.get("from") ?? null,
    to: url.searchParams.get("to") ?? null,
    limit: url.searchParams.get("limit") ? Number(url.searchParams.get("limit")) : undefined,
    offset: url.searchParams.get("offset") ? Number(url.searchParams.get("offset")) : undefined,
  });
  return NextResponse.json({ ok: true, report: result.report, logs: result.logs });
}
