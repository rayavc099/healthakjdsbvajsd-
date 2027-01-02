import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { createAdminExercise, listAdminExercises } from "@/server/admin-content-service";
import { AdminInputError } from "@/server/admin-users-service";

/**
 * GET /api/v1/admin/exercises — list/filter (exercises.edit)
 * POST /api/v1/admin/exercises — create with media (exercises.edit)
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("exercises.edit")) {
    return jsonError("FORBIDDEN", "برای مشاهده حرکات، مجوز لازم است.", 403);
  }

  const url = new URL(request.url);
  const result = await listAdminExercises({
    search: url.searchParams.get("search") ?? null,
    category: url.searchParams.get("category") ?? null,
    difficulty: url.searchParams.get("difficulty") ?? null,
    status: url.searchParams.get("status") ?? null,
    includeArchived: url.searchParams.get("includeArchived") === "true",
    limit: url.searchParams.get("limit") ? Number(url.searchParams.get("limit")) : undefined,
    offset: url.searchParams.get("offset") ? Number(url.searchParams.get("offset")) : undefined,
  });
  return NextResponse.json({ ok: true, exercises: result.exercises, total: result.total });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const admin = await getAdminContext(user.id);
  if (!admin) return jsonError("FORBIDDEN", "این حساب نقش ادمین ندارد.", 403);
  if (!admin.permissions.includes("exercises.edit")) {
    return jsonError("FORBIDDEN", "برای افزودن حرکت، مجوز لازم است.", 403);
  }

  const body = await request.json().catch(() => ({}));
  try {
    const result = await createAdminExercise(body ?? {}, user.id);
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    if (e instanceof AdminInputError) {
      return jsonError(e.code, e.message, 422);
    }
    throw e;
  }
}
