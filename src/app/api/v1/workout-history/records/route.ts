/**
 * GET /api/v1/workout-history/records
 *
 * Personal records per exercise (best weight, best reps).
 *
 * P3-T05 — workout history & analytics (spec 8.6).
 */
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getPersonalRecords } from "@/server/workout-history-service";

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const records = await getPersonalRecords(user.id);
  return Response.json({ ok: true, count: records.length, items: records });
}
