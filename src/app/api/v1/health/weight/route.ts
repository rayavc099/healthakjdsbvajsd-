import { getCurrentUser } from "@/server/auth";
import { logWeight } from "@/server/weight-service";
import { jsonError, readJsonBody } from "@/server/http";

/**
 * POST /api/v1/health/weight  { weightKg, measuredAt? }
 * Log one weigh-in. The guidance about consistent conditions lives in the UI.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const body = await readJsonBody<{ weightKg?: unknown; measuredAt?: unknown }>(request);
  if (!body) return jsonError("VALIDATION_ERROR", "بدنه درخواست نامعتبر است.", 422);

  let measuredAt = new Date();
  if (typeof body.measuredAt === "string") {
    const parsed = new Date(body.measuredAt);
    if (Number.isNaN(parsed.getTime())) {
      return jsonError("VALIDATION_ERROR", "زمان اندازه‌گیری معتبر نیست.", 422);
    }
    measuredAt = parsed;
  }

  const result = await logWeight(user.id, body.weightKg, measuredAt);
  if (!result.ok) return jsonError(result.code, result.messageFa, 422);
  return Response.json({ ok: true, entry: result.entry }, { status: 201 });
}
