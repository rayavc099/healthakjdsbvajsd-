import { getCurrentUser } from "@/server/auth";
import { completeHabit } from "@/server/habits-service";
import { jsonError, readJsonBody } from "@/server/http";

/**
 * POST /api/v1/habits/{id}/complete → check off a habit for today (or a
 * given date). Idempotent: re-checking the same day is a gentle no-op.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const { id } = await context.params;
  const body = await readJsonBody<Record<string, unknown>>(request);
  const result = await completeHabit(user.id, id, {
    onDate: body?.onDate,
    timeZone: user.timezone,
  });
  if (!result.ok) {
    const status = result.code === "NOT_SCHEDULED" ? 409 : result.code === "NOT_FOUND" ? 404 : 422;
    return jsonError(result.code, result.messageFa, status);
  }
  return Response.json(
    {
      ok: true,
      alreadyDone: result.alreadyDone,
      dateIso: result.dateIso,
      habit: result.habit,
      summary: result.summary,
    },
    { status: result.alreadyDone ? 200 : 201 },
  );
}
