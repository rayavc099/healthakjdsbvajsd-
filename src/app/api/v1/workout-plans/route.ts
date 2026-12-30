/**
 * GET /api/v1/workout-plans — list the user's active workout plans.
 * POST /api/v1/workout-plans — create a new plan (usually from generate).
 *
 * P3-T03 — workout plan generator (spec 8.4).
 */
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import {
  generateWorkoutPlan,
  getWorkoutPlan,
  listWorkoutPlans,
  type PlanInputs,
} from "@/server/workout-plan-service";

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const plans = await listWorkoutPlans(user.id);
  return Response.json({ ok: true, count: plans.length, items: plans });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return jsonError("VALIDATION_ERROR", "بدن درخواست معتبر نیست.", 422);
  }

  const goalType = body.goalType;
  const level = body.level;
  const sessionsRaw = body.sessionsPerWeek;
  const locationType = body.locationType;
  const equipment = body.equipment;
  const titleFa = body.titleFa;

  if (goalType == null || level == null || sessionsRaw == null || locationType == null) {
    return jsonError("VALIDATION_ERROR", "هدف، سطح، تعداد جلسات و مکان الزامی هستند.", 422);
  }
  if (!["lose", "maintain", "gain", "muscle"].includes(goalType)) {
    return jsonError("VALIDATION_ERROR", "هدف معتبر نیست.", 422);
  }
  if (!["beginner", "intermediate", "advanced"].includes(level)) {
    return jsonError("VALIDATION_ERROR", "سطح معتبر نیست.", 422);
  }
  const sessions = Number(sessionsRaw);
  if (!Number.isInteger(sessions) || sessions < 1 || sessions > 7) {
    return jsonError("VALIDATION_ERROR", "تعداد جلسات باید عدد صحیح بین ۱ تا ۷ باشد.", 422);
  }
  if (!["home", "gym", "both"].includes(locationType)) {
    return jsonError("VALIDATION_ERROR", "مکان معتبر نیست.", 422);
  }
  const equipList = Array.isArray(equipment) ? equipment : [];

  const inputs: PlanInputs = {
    userId: user.id,
    goalType,
    level: level as "beginner" | "intermediate" | "advanced",
    sessionsPerWeek: sessions,
    locationType: locationType as "home" | "gym" | "both",
    equipment: equipList,
    titleFa: typeof titleFa === "string" ? titleFa : undefined,
  };

  const result = await generateWorkoutPlan(inputs);
  return Response.json({ ok: true, ...result });
}
