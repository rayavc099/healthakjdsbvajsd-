import { getCurrentUser } from "@/server/auth";
import { getAiUsageSummary } from "@/server/settings-service";
import { jsonError } from "@/server/http";

/**
 * GET /api/v1/ai/usage — the current user's AI consumption and the plan cap.
 * Only the user's own rows are counted (never a global admin number).
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const usage = await getAiUsageSummary(user.id);
  return Response.json({ ok: true, usage });
}
