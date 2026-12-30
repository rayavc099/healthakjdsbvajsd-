import { getCurrentUser } from "@/server/auth";
import { getAdminRoleKey } from "@/server/admin-auth";
import { updateGatewayConfig } from "@/server/ai-gateway";
import { jsonError, readJsonBody } from "@/server/http";

/**
 * PUT /api/v1/ai/gateway/config — admin (super_admin) only.
 * Body: { textModel?, imageModel?, provider?, baseUrl? }.
 * Only non-secret, admin-tunable config. The API key is NEVER accepted here
 * — it lives only in server env (Master Plan rule 7).
 */
export async function PUT(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  if ((await getAdminRoleKey(user.id, "super_admin")) !== "super_admin") {
    return jsonError("FORBIDDEN", "دسترسی ادمین لازم است.", 403);
  }

  const body = await readJsonBody<Record<string, unknown>>(request);
  if (!body || typeof body !== "object") {
    return jsonError("INVALID_BODY", "بدنه‌ی JSON معتبر است.", 422);
  }

  const gateway = await updateGatewayConfig(
    {
      textModel: body.textModel as string | undefined,
      imageModel: body.imageModel as string | undefined,
      provider: body.provider as string | undefined,
      baseUrl: body.baseUrl as string | undefined,
    },
    user.id,
  );
  return Response.json({ ok: true, gateway });
}
