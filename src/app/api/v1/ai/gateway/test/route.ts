import { getCurrentUser } from "@/server/auth";
import { getAdminRoleKey } from "@/server/admin-auth";
import { testConnection } from "@/server/ai-gateway";
import { jsonError } from "@/server/http";

/**
 * POST /api/v1/ai/gateway/test — admin (super_admin) only.
 * Probes the configured provider chain with a minimal request and reports
 * latency/mode. Writes no user usage row (no user consumption involved).
 */
export async function POST() {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  if ((await getAdminRoleKey(user.id, "super_admin")) !== "super_admin") {
    return jsonError("FORBIDDEN", "دسترسی ادمین لازم است.", 403);
  }

  const result = await testConnection();
  return Response.json({ ok: true, connection: result });
}
