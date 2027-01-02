import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { getQcTestResults } from "@/server/admin-qc-service";

/** GET /api/v1/admin/qc/tests — automated health-check results (qc.view) */
export async function GET(_request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("qc.view")) {
    return jsonError("FORBIDDEN", "برای پنل کنترل کیفیت، مجوز لازم است.", 403);
  }
  const result = await getQcTestResults();
  return NextResponse.json({ ok: true, ...result });
}
