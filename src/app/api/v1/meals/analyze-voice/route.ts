import { getCurrentUser } from "@/server/auth";
import { jsonError, readJsonBody } from "@/server/http";
import { analyzeVoice, listVoiceFoods } from "@/server/voice-logging-service";

/**
 * POST /api/v1/meals/analyze-voice
 *
 * «ثبت صوتی» (P2-T07) — the voice half of the flow.
 *
 * The body carries the transcript (what was said, or what the user typed).
 * The service resolves spoken food names against the database's own names
 * and aliases, turns spoken amounts into grams from each food's own
 * portions, and returns a PROPOSAL: components with uncertainty ranges,
 * questions about anything uncertain, and Persian warnings.
 *
 * Nothing is logged here. Logging is a separate, explicit step — the user
 * first sees the proposal and confirms.
 *
 * Until P4 there is no speech-to-text service, so the parser is a
 * deterministic simulator: the transcript is read as Persian text.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const body = await readJsonBody<{
    transcript?: string;
    mealTypeHint?: string | null;
    portions?: number | null;
  }>(request);
  if (!body) return jsonError("VALIDATION_ERROR", "بدنه درخواست نامعتبر است.", 422);
  if (typeof body.transcript !== "string" || !body.transcript.trim()) {
    return jsonError("VALIDATION_ERROR", "متن گفتار را وارد کنید.", 422);
  }

  const result = await analyzeVoice({
    userId: user.id,
    transcript: body.transcript.trim(),
    mealTypeHint: body.mealTypeHint ?? null,
    portions: typeof body.portions === "number" ? body.portions : null,
  });

  if (!result.ok) {
    const status =
      result.code === "VOICE_DAILY_LIMIT" ? 429 : 422;
    return jsonError(result.code, result.messageFa, status, result.details);
  }

  return Response.json({ ok: true, ...result.value });
}

/**
 * GET /api/v1/meals/analyze-voice/foods?q=
 *
 * The quick manual selection: the foods the user can pick so the voice flow
 * can propose their real components. The user's own foods are in the list
 * too — they may log a voice note about their own dish.
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const url = new URL(request.url);
  const query = url.searchParams.get("q") ?? undefined;
  const foods = await listVoiceFoods(user.id, query);
  return Response.json({ ok: true, count: foods.length, items: foods });
}
