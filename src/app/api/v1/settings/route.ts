import { getCurrentUser } from "@/server/auth";
import { getConsents, getUserSettings, setConsent, setUserSettings } from "@/server/settings-service";
import { jsonError, readJsonBody } from "@/server/http";

/**
 * GET /api/v1/settings — the user's display/unit preferences and the full
 * consent state (spec 15 «مدیریت رضایت»).
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const [settings, consents] = await Promise.all([getUserSettings(user.id), getConsents(user.id)]);
  return Response.json({ ok: true, settings, consents });
}

/**
 * PATCH /api/v1/settings — update the unit preferences.
 * Partial updates keep the other field untouched.
 */
export async function PATCH(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const body = await readJsonBody<Record<string, unknown>>(request);
  if (!body) return jsonError("VALIDATION_ERROR", "بدنه درخواست نامعتبر است.", 422);

  const result = await setUserSettings(user.id, {
    weightUnit: body.weightUnit as string | undefined,
    volumeUnit: body.volumeUnit as string | undefined,
  });
  if (!result.ok) {
    return jsonError(result.code, result.messageFa, 422, result.issues ? { issues: result.issues } : undefined);
  }
  return Response.json({ ok: true, settings: result.value });
}

/**
 * PUT /api/v1/settings — grant or revoke ONE consent.
 * The body is `{ key, granted }`. Required consents (health data) cannot be
 * revoked while the account is active; the user is told to delete the
 * account instead.
 */
export async function PUT(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const body = await readJsonBody<{ key?: unknown; granted?: unknown }>(request);
  if (!body || typeof body.key !== "string" || typeof body.granted !== "boolean") {
    return jsonError("VALIDATION_ERROR", "کلید و وضعیت رضایت را بفرستید.", 422);
  }

  const result = await setConsent(user.id, body.key, body.granted);
  if (!result.ok) {
    return jsonError(result.code, result.messageFa, 422);
  }
  return Response.json({
    ok: true,
    consent: result.value,
    consents: await getConsents(user.id),
  });
}
