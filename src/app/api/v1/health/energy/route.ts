import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdaptiveEnergy } from "@/server/adaptive-energy-service";
import { todayInTimeZone } from "@/lib/meal";

/**
 * GET /api/v1/health/energy
 *
 * P5-T05 — Adaptive Energy Engine (spec 4.5): TDEE calibrated from the
 * user's own multi-week logged kcal and weight trend, with an honest
 * confidence level. Only when enough data exists; otherwise the static
 * formula TDEE stands and the note says why.
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const todayIso = todayInTimeZone(user.timezone ?? "Asia/Tehran");
  const energy = await getAdaptiveEnergy(user.id, user.timezone ?? "Asia/Tehran", todayIso);
  return NextResponse.json({ ok: true, energy });
}
