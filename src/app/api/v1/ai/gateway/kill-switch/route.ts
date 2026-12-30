import { getCurrentUser } from "@/server/auth";
import { getAdminRoleKey } from "@/server/admin-auth";
import { setKillSwitch } from "@/server/ai-gateway";
import { jsonError, readJsonBody } from "@/server/http";

/**
 * POST /api/v1/ai/gateway/kill-switch — admin (super_admin) only.
 * Body: { active: boolean }. When active, every AI gateway call is refused
 * and logged; the rest of the app (manual logging) keeps working.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  if ((await getAdminRoleKey(user.id, "super_admin")) !== "super_admin") {
    return jsonError("FORBIDDEN", "دسترسی ادمین لازم است.", 403);
  }

  const body = await readJsonBody<{ active?: unknown }>(request);
  if (typeof body?.active !== "boolean") {
    return jsonError("INVALID_BODY", "فیلد active لزوماً boolean است.", 422);
  }

  const gateway = await setKillSwitch(body.active, user.id);
  return Response.json({ ok: true, gateway });
}
