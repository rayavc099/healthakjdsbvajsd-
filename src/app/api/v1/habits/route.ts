import { getCurrentUser } from "@/server/auth";
import { createHabit, getSummary, listHabits, listPresets } from "@/server/habits-service";
import { jsonError, readJsonBody } from "@/server/http";

/**
 * Habits (P5-T01):
 *  - GET /api/v1/habits → the user's habits (with today's status + streaks),
 *    the preset catalog and today's gentle summary
 *  - POST /api/v1/habits → create a personal or preset habit
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const [habits, summary] = await Promise.all([
    listHabits(user.id, user.timezone),
    getSummary(user.id, user.timezone),
  ]);
  return Response.json({ ok: true, habits, presets: listPresets(), summary });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const body = await readJsonBody<Record<string, unknown>>(request);
  const result = await createHabit(user.id, body ?? {});
  if (!result.ok) {
    const status = result.code === "DUPLICATE" ? 409 : 422;
    return jsonError(result.code, result.messageFa, status);
  }
  return Response.json({ ok: true, habit: result.habit }, { status: 201 });
}
