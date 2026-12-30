import { getCurrentUser } from "@/server/auth";
import { jsonError, readJsonBody } from "@/server/http";
import { commitVoiceMeal } from "@/server/voice-logging-service";
import type { VoiceCorrection } from "@/server/voice-logging-service";

/**
 * POST /api/v1/meals/analyze-voice/commit
 *
 * The user confirmed the corrected list → the meal is logged.
 *
 * The meal is stored with `source: "voice"` and the recording is attached
 * to it. The nutrition is the snapshot the meal pipeline computes from
 * `food_nutrients` — the proposal never carried a number.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const body = await readJsonBody<{
    recordingId?: string | null;
    mealType?: string;
    loggedAt?: string;
    notes?: string | null;
    items?: VoiceCorrection[];
  }>(request);
  if (!body) return jsonError("VALIDATION_ERROR", "بدنه درخواست نامعتبر است.", 422);

  const result = await commitVoiceMeal(user.id, body);
  if (!result.ok) {
    const status = result.code === "NOT_FOUND" ? 404 : 422;
    return jsonError(result.code, result.messageFa, status, result.details);
  }

  return Response.json({ ok: true, meal: result.value }, { status: 201 });
}
