import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { verifyAdminFood } from "@/server/admin-food-service";

/**
 * POST /api/v1/admin/foods/{id}/verify — mark a food verified (foods.verify)
 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("foods.verify")) {
    return jsonError("FORBIDDEN", "برای تأیید غذا، مجوز لازم است.", 403);
  }

  const { id } = await params;
  const result = await verifyAdminFood(id, user.id);
  if (!result) return jsonError("NOT_FOUND", "غذا یافت نشد.", 404);
  return NextResponse.json(result);
}
