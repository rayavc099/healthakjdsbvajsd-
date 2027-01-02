import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { AdminInputError, sendAdminNotification } from "@/server/admin-users-service";

/**
 * POST /api/v1/admin/notifications — { userId?, audience?, titleFa, bodyFa, channel? }
 *
 * Sends a manual notification to one user or an audience
 * (notifications.manage, audited).
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("notifications.manage")) {
    return jsonError("FORBIDDEN", "برای ارسال اعلان، مجوز لازم است.", 403);
  }

  const body = await request.json().catch(() => ({}));
  try {
    const result = await sendAdminNotification(
      {
        userId: body?.userId ?? null,
        audience: body?.audience ?? null,
        titleFa: String(body?.titleFa ?? ""),
        bodyFa: String(body?.bodyFa ?? ""),
        channel: body?.channel ?? null,
      },
      user.id,
    );
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    if (e instanceof AdminInputError) {
      return jsonError(e.code, e.message, 422);
    }
    throw e;
  }
}
