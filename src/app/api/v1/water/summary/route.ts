import { getCurrentUser } from "@/server/auth";
import { getWaterOverview } from "@/server/water-service";
import { jsonError } from "@/server/http";

/**
 * GET /api/v1/water/summary
 * Today's water card plus the simple seven-day history (spec 7).
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const overview = await getWaterOverview(user.id, user.timezone ?? "Asia/Tehran");
  return Response.json({ ok: true, water: overview });
}
