import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { getQcServiceStatus, listQcAiResponses, listQcPaymentErrors, listQcSuspiciousFoods } from "@/server/admin-qc-service";

/**
 * GET /api/v1/admin/qc/summary — everything the QC panel shows (qc.view):
 * suspicious foods, untrustworthy AI responses, payment/API errors and
 * live service status.
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("qc.view")) {
    return jsonError("FORBIDDEN", "برای پنل کنترل کیفیت، مجوز لازم است.", 403);
  }

  const feature = new URL(request.url).searchParams.get("feature") ?? "";
  const [suspicious, aiResponses, paymentErrors, status] = await Promise.all([
    listQcSuspiciousFoods(),
    listQcAiResponses({ feature }),
    listQcPaymentErrors(),
    getQcServiceStatus(),
  ]);
  return NextResponse.json({
    ok: true,
    suspiciousFoods: suspicious,
    aiResponses: aiResponses.responses,
    paymentErrors,
    serviceStatus: status.status,
  });
}
