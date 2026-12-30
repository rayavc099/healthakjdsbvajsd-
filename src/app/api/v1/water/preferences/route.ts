import { getCurrentUser } from "@/server/auth";
import { getWaterPreferences, setWaterPreferences } from "@/server/water-service";
import { jsonError, readJsonBody } from "@/server/http";

/** GET /api/v1/water/preferences — the user's water goal, glass and reminder. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const preferences = await getWaterPreferences(user.id);
  return Response.json({ ok: true, preferences });
}

/**
 * PUT /api/v1/water/preferences
 * Adjustable goal (a general guide, not a prescription), personal glass size,
 * quick amounts and the in-app reminder.
 */
export async function PUT(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const body = await readJsonBody<Record<string, unknown>>(request);
  if (!body) return jsonError("VALIDATION_ERROR", "بدنه درخواست نامعتبر است.", 422);

  const result = await setWaterPreferences(user.id, body as never);
  if (!result.ok) {
    return jsonError("VALIDATION_ERROR", "تنظیمات آب معتبر نیست.", 422, result.issues);
  }
  return Response.json({ ok: true, preferences: result.preferences });
}
