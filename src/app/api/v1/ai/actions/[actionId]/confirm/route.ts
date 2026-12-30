import { getCurrentUser } from "@/server/auth";
import { confirmAiAction } from "@/server/ai-tools";
import { jsonError, readJsonBody } from "@/server/http";

/**
 * POST /api/v1/ai/actions/{actionId}/confirm — the user's explicit
 * confirmation (or rejection) of a write-tool proposal.
 *
 * Body: { confirm?: boolean } — default true. Only the owner may resolve
 * their own action; an expired action can no longer be confirmed; a
 * confirmed action that fails to execute is marked `failed` with the reason.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ actionId: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const { actionId } = await params;
  const body = await readJsonBody<{ confirm?: unknown }>(request);
  const confirm = body?.confirm === undefined ? true : body.confirm === true;

  const result = await confirmAiAction(user.id, actionId, confirm);
  if (!result.ok) {
    const status = result.code === "NOT_FOUND" ? 404 : result.code === "ALREADY_RESOLVED" ? 409 : 400;
    return jsonError(result.code, result.messageFa, status);
  }
  return Response.json({ ok: true, action: result.action });
}
