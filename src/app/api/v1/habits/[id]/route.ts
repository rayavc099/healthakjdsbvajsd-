import { getCurrentUser } from "@/server/auth";
import { deleteHabit } from "@/server/habits-service";
import { jsonError } from "@/server/http";

/** DELETE /api/v1/habits/{id} → remove a habit (ownership checked). */
export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const { id } = await context.params;
  const result = await deleteHabit(user.id, id);
  if (!result.ok) {
    return jsonError(result.code, result.messageFa, result.code === "NOT_FOUND" ? 404 : 422);
  }
  return Response.json({ ok: true });
}
