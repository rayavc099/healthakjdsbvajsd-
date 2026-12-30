import { getCurrentUser } from "@/server/auth";
import { getWeightReport } from "@/server/weight-service";
import { jsonError } from "@/server/http";

/**
 * GET /api/v1/health/weights?from=YYYY-MM-DD&to=YYYY-MM-DD
 * The weigh-in history plus the trend (7-day moving average) and the body
 * numbers. BMI is never returned without the trend and the waist next to it.
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const url = new URL(request.url);
  const fromRaw = url.searchParams.get("from");
  const toRaw = url.searchParams.get("to");
  const from = fromRaw ? new Date(`${fromRaw}T00:00:00.000Z`) : undefined;
  const to = toRaw ? new Date(`${toRaw}T23:59:59.999Z`) : undefined;
  if ((fromRaw && Number.isNaN(from!.getTime())) || (toRaw && Number.isNaN(to!.getTime()))) {
    return jsonError("VALIDATION_ERROR", "قالب تاریخ باید YYYY-MM-DD باشد.", 422);
  }

  const report = await getWeightReport(user.id, { from, to });
  return Response.json({ ok: true, ...report });
}
