import { getCurrentUser } from "@/server/auth";
import { latestMeasurement, logMeasurement } from "@/server/weight-service";
import { jsonError, readJsonBody } from "@/server/http";

/**
 * POST /api/v1/health/measurements
 * Record body measurements (waist, hip, …). The waist is what makes BMI
 * meaningful — it is always shown next to the weight trend (spec 4.2).
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const body = await readJsonBody<Record<string, unknown>>(request);
  if (!body) return jsonError("VALIDATION_ERROR", "بدنه درخواست نامعتبر است.", 422);

  const numeric = (key: string): number | null => {
    const value = body[key];
    if (value == null) return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : NaN;
  };

  const measuredAt = typeof body.measuredAt === "string" ? new Date(body.measuredAt) : new Date();
  if (Number.isNaN(measuredAt.getTime())) {
    return jsonError("VALIDATION_ERROR", "زمان اندازه‌گیری معتبر نیست.", 422);
  }

  const result = await logMeasurement(user.id, {
    measuredAt,
    waistCm: numeric("waistCm"),
    hipCm: numeric("hipCm"),
    neckCm: numeric("neckCm"),
    chestCm: numeric("chestCm"),
    armCm: numeric("armCm"),
    thighCm: numeric("thighCm"),
    calfCm: numeric("calfCm"),
    bodyFatPercent: numeric("bodyFatPercent"),
    notes: typeof body.notes === "string" ? body.notes : null,
  });
  if (!result.ok) return jsonError(result.code, result.messageFa, 422);
  return Response.json({ ok: true, measurement: result.measurement }, { status: 201 });
}

/** GET /api/v1/health/measurements — the latest body measurement. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const measurement = await latestMeasurement(user.id);
  return Response.json({ ok: true, measurement });
}
