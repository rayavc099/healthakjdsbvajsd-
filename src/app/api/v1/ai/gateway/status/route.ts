import { getCurrentUser } from "@/server/auth";
import { getGatewayStatus } from "@/server/ai-gateway";
import { jsonError } from "@/server/http";

/**
 * GET /api/v1/ai/gateway/status — gateway state for the app UI:
 * mode (live/simulated), kill switch, resolved models and provider.
 * Never exposes any secret (the API key never leaves server env).
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const gateway = await getGatewayStatus();
  return Response.json({ ok: true, gateway });
}
