import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { createAdminFood, listAdminFoods } from "@/server/admin-food-service";
import { AdminInputError } from "@/server/admin-users-service";

/**
 * GET /api/v1/admin/foods?search=&category=&verificationStatus=&includeInactive=&limit=&offset=
 * POST /api/v1/admin/foods — create a reference food (foods.edit)
 *
 * P6-T03 — the Nutrition Editor's food library. Reference foods only.
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("foods.view")) {
    return jsonError("FORBIDDEN", "برای مشاهده غذاها، مجوز لازم است.", 403);
  }

  const url = new URL(request.url);
  const result = await listAdminFoods({
    search: url.searchParams.get("search") ?? null,
    category: url.searchParams.get("category") ?? null,
    verificationStatus: url.searchParams.get("verificationStatus") ?? null,
    includeInactive: url.searchParams.get("includeInactive") === "true",
    limit: url.searchParams.get("limit") ? Number(url.searchParams.get("limit")) : undefined,
    offset: url.searchParams.get("offset") ? Number(url.searchParams.get("offset")) : undefined,
  });
  return NextResponse.json({ ok: true, foods: result.foods, total: result.total });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("foods.edit")) {
    return jsonError("FORBIDDEN", "برای افزودن غذا، مجوز لازم است.", 403);
  }

  const body = await request.json().catch(() => ({}));
  try {
    const result = await createAdminFood(body ?? {}, user.id);
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    if (e instanceof AdminInputError) {
      return jsonError(e.code, e.message, 422);
    }
    throw e;
  }
}
