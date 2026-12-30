import { getCurrentUser } from "@/server/auth";
import { deleteWater } from "@/server/dashboard-service";
import { jsonError } from "@/server/http";

/** DELETE /api/v1/water/{id} — undo one water entry. */
export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const { id } = await context.params;
  const removed = await deleteWater(user.id, id);
  if (!removed) return jsonError("NOT_FOUND", "ثبت آب پیدا نشد.", 404);
  return Response.json({ ok: true, id });
}
