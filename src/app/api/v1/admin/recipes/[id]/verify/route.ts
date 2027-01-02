import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { verifyAdminRecipe } from "@/server/admin-content-service";

/**
 * POST /api/v1/admin/recipes/{id}/verify — expert verification (recipes.edit)
 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("recipes.edit")) {
    return jsonError("FORBIDDEN", "برای تأیید رسپی، مجوز لازم است.", 403);
  }

  const { id } = await params;
  const result = await verifyAdminRecipe(id, user.id);
  if (!result) return jsonError("NOT_FOUND", "رسپی یافت نشد.", 404);
  return NextResponse.json(result);
}
