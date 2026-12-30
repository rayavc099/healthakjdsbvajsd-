/**
 * GET /api/v1/workout-history/suggest
 *
 * Deterministic next-session suggestion (no AI).
 *
 * P3-T05 — workout history & analytics (spec 8.6).
 */
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { suggestNextSession } from "@/server/workout-history-service";

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const suggestion = await suggestNextSession(user.id);
  return Response.json({ ok: true, ...suggestion });
}
