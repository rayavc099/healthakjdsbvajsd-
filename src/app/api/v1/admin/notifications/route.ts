import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import {
  createAdminNotification,
  getAdminNotificationReport,
  listAdminNotifications,
} from "@/server/admin-home-service";
import { AdminInputError } from "@/server/admin-users-service";

/**
 * GET /api/v1/admin/notifications — list sent/scheduled notifications (notifications.manage)
 * POST /api/v1/admin/notifications — { userId?, audience?, audienceJson?, titleFa, bodyFa, channel?, scheduledAt? }
 *
 * Sends a manual notification to one user or an audience, optionally
 * scheduled for the future (notifications.manage, audited).
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("notifications.manage")) {
    return jsonError("FORBIDDEN", "برای ارسال اعلان، مجوز لازم است.", 403);
  }
  const includeAll = new URL(request.url).searchParams.get("includeAll") === "true";
  const result = await listAdminNotifications({ includeAll });
  return NextResponse.json({ ok: true, notifications: result.notifications });
}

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
    const result = await createAdminNotification(
      {
        userId: body?.userId ?? null,
        audience: body?.audience ?? null,
        audienceJson: body?.audienceJson ?? null,
        titleFa: String(body?.titleFa ?? ""),
        bodyFa: String(body?.bodyFa ?? ""),
        channel: body?.channel ?? null,
        scheduledAt: body?.scheduledAt ?? null,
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
