import { getCurrentUser } from "@/server/auth";
import { jsonError, readJsonBody } from "@/server/http";
import { previewVoiceMeal } from "@/server/voice-logging-service";
import type { VoiceCorrection } from "@/server/voice-logging-service";

/**
 * POST /api/v1/meals/analyze-voice/preview
 *
 * The numbers of the corrected list, computed from the reference database.
 *
 * The client never sends a calorie or a macro — it sends the components the
 * user settled on, and the server computes what they come to, exactly as
 * the manual meal flow does. This is what the user sees BEFORE confirming.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const body = await readJsonBody<{
    mealType?: string;
    loggedAt?: string;
    notes?: string | null;
    items?: VoiceCorrection[];
  }>(request);
  if (!body) return jsonError("VALIDATION_ERROR", "بدنه درخواست نامعتبر است.", 422);

  const result = await previewVoiceMeal(user.id, body);
  if (!result.ok) {
    const status = result.code === "NOT_FOUND" ? 404 : 422;
    return jsonError(result.code, result.messageFa, status, result.details);
  }

  return Response.json({ ok: true, ...result.value });
}
