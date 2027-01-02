import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { createAdminRecipe, listAdminRecipes } from "@/server/admin-content-service";
import { AdminInputError } from "@/server/admin-users-service";

/**
 * GET /api/v1/admin/recipes — list/filter (recipes.edit)
 * POST /api/v1/admin/recipes — create (recipes.edit); nutrition computed
 * automatically from the ingredients' mapped reference foods.
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("recipes.edit")) {
    return jsonError("FORBIDDEN", "برای مشاهده رسپی‌ها، مجوز لازم است.", 403);
  }

  const url = new URL(request.url);
  const result = await listAdminRecipes({
    search: url.searchParams.get("search") ?? null,
    status: url.searchParams.get("status") ?? null,
    includeArchived: url.searchParams.get("includeArchived") === "true",
    limit: url.searchParams.get("limit") ? Number(url.searchParams.get("limit")) : undefined,
    offset: url.searchParams.get("offset") ? Number(url.searchParams.get("offset")) : undefined,
  });
  return NextResponse.json({ ok: true, recipes: result.recipes, total: result.total });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("recipes.edit")) {
    return jsonError("FORBIDDEN", "برای افزودن رسپی، مجوز لازم است.", 403);
  }

  const body = await request.json().catch(() => ({}));
  try {
    const result = await createAdminRecipe(body ?? {}, user.id);
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    if (e instanceof AdminInputError) {
      return jsonError(e.code, e.message, 422);
    }
    throw e;
  }
}
