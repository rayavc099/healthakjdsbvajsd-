import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { createAdminHomeBanner, listAdminHomeBanners } from "@/server/admin-home-service";
import { AdminInputError } from "@/server/admin-users-service";

/**
 * GET /api/v1/admin/home/banners — published home banners (content.manage)
 * POST /api/v1/admin/home/banners — create a banner (content.manage, audited)
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("content.manage")) {
    return jsonError("FORBIDDEN", "برای مدیریت محتوا، مجوز لازم است.", 403);
  }
  const includeDrafts = new URL(request.url).searchParams.get("includeDrafts") === "true";
  const result = await listAdminHomeBanners({ includeDrafts });
  return NextResponse.json({ ok: true, banners: result.banners });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("content.manage")) {
    return jsonError("FORBIDDEN", "برای مدیریت محتوا، مجوز لازم است.", 403);
  }

  const body = await request.json().catch(() => ({}));
  try {
    const result = await createAdminHomeBanner(body ?? {}, user.id);
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    if (e instanceof AdminInputError) {
      return jsonError(e.code, e.message, 422);
    }
    throw e;
  }
}
