import { getCurrentUser } from "@/server/auth";
import { executeAiTool } from "@/server/ai-tools";
import { jsonError, readJsonBody } from "@/server/http";

/**
 * POST /api/v1/ai/tools/{toolId}/execute — run one AI tool.
 *
 * Read tools answer immediately. Write tools (log_food, log_water,
 * create_meal_plan) NEVER write here: they return a pending action with a
 * human-readable proposal, and the meal/water/plan is written only by
 * confirming that action.
 */
export async function POST(request: Request, { params }: { params: Promise<{ toolId: string }> }) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const { toolId } = await params;
  const args = await readJsonBody<Record<string, unknown>>(request);
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    return jsonError("INVALID_BODY", "بدنه باید یک اپیکت JSON باشد.", 422);
  }

  const outcome = await executeAiTool(user.id, toolId, args);
  if (!outcome.ok) {
    return jsonError(outcome.code, outcome.messageFa, outcome.code === "VALIDATION_ERROR" ? 422 : 400, outcome.details);
  }
  return Response.json({ ok: true, toolId, result: outcome.data });
}
