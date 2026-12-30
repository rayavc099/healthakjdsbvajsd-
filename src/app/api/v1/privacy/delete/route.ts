import { getCurrentUser } from "@/server/auth";
import { deleteAccount } from "@/server/settings-service";
import { jsonError, readJsonBody } from "@/server/http";

/**
 * DELETE /api/v1/privacy/delete — delete the account and purge the user's
 * health data (spec 15 «سیاست نگهداری/حذف»).
 *
 * The client must send `{ confirm: true }`: an accidental DELETE must never
 * destroy health data.
 */
export async function DELETE(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const body = await readJsonBody<{ confirm?: unknown }>(request);
  if (!body || body.confirm !== true) {
    return jsonError(
      "CONFIRMATION_REQUIRED",
      "برای حذف حساب باید تأیید صریح بفرستید (confirm: true).",
      422,
    );
  }

  const result = await deleteAccount(user.id);
  return Response.json({ ok: true, purged: result.purged, accountStatus: result.accountStatus });
}
