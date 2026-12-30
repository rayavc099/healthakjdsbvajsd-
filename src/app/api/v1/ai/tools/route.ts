import { getCurrentUser } from "@/server/auth";
import { listAiTools } from "@/server/ai-tools";
import { jsonError } from "@/server/http";

/**
 * GET /api/v1/ai/tools — the tool catalogue (12 tools, spec 9.3):
 * 9 read tools that answer from real data, and 3 write tools that only
 * produce a confirmation-pending proposal.
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  return Response.json({ ok: true, tools: listAiTools() });
}
