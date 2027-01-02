import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { setAdminRecipeStatus } from "@/server/admin-content-service";
import { AdminInputError } from "@/server/admin-users-service";

/**
 * POST /api/v1/admin/recipes/{id}/status — { status: draft|published|archived }
 *
 * Published requires prior expert verification (recipes.edit).
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("recipes.edit")) {
    return jsonError("FORBIDDEN", "برای تغییر وضعیت رسپی، مجوز لازم است.", 403);
  }

  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  try {
    const result = await setAdminRecipeStatus(id, String(body?.status ?? ""), user.id);
    if (!result) return jsonError("NOT_FOUND", "رسپی یافت نشد.", 404);
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof AdminInputError) {
      return jsonError(e.code, e.message, 422);
    }
    throw e;
  }
}
