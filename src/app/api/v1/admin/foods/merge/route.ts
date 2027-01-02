import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { mergeAdminFoods } from "@/server/admin-food-service";
import { AdminInputError } from "@/server/admin-users-service";

/**
 * POST /api/v1/admin/foods/merge — { sourceId, targetId }
 *
 * Merge a duplicate food into the target: child rows move to the target and
 * the source is deactivated (foods.verify, audited).
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("foods.verify")) {
    return jsonError("FORBIDDEN", "برای ادغام غذا، مجوز لازم است.", 403);
  }

  const body = await request.json().catch(() => ({}));
  try {
    const result = await mergeAdminFoods(String(body?.sourceId ?? ""), String(body?.targetId ?? ""), user.id);
    if (!result) return jsonError("NOT_FOUND", "غذای منبع یا هدف یافت نشد.", 404);
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof AdminInputError) {
      return jsonError(e.code, e.message, 422);
    }
    throw e;
  }
}
