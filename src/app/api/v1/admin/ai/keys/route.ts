import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { createAdminAiApiKey } from "@/server/admin-ai-service";
import { AdminInputError } from "@/server/admin-users-service";

/**
 * POST /api/v1/admin/ai/keys — create/rotate a key in the vault (ai.keys.manage)
 *
 * The plaintext key is returned ONCE for the admin to copy; the vault
 * stores only a masked form + a hash and never renders the secret again.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("ai.keys.manage")) {
    return jsonError("FORBIDDEN", "برای مدیریت کلیدهای API، مجوز لازم است.", 403);
  }

  const body = await request.json().catch(() => ({}));
  try {
    const result = await createAdminAiApiKey(body ?? {}, user.id);
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    if (e instanceof AdminInputError) {
      return jsonError(e.code, e.message, 422);
    }
    throw e;
  }
}
