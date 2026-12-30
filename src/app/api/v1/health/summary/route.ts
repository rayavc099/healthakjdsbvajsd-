import { getCurrentUser } from "@/server/auth";
import { buildDashboard } from "@/server/dashboard-service";
import { jsonError } from "@/server/http";

/**
 * GET /api/v1/health/summary
 * The live home dashboard: consumed / remaining / goal kcal (engine numbers),
 * today's macros, today's meals and the water tally.
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const dashboard = await buildDashboard(user.id, user.timezone ?? "Asia/Tehran");
  return Response.json({ ok: true, ...dashboard });
}
