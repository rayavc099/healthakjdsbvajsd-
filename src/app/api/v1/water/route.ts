import { getCurrentUser } from "@/server/auth";
import { getWaterOverview, setWaterPreferences } from "@/server/water-service";
import { logWater, deleteWater } from "@/server/dashboard-service";
import { jsonError, readJsonBody } from "@/server/http";
import { isBeverageType } from "@/lib/water";

/**
 * POST /api/v1/water
 * Two jobs on one path (the contract keeps them separate in the spec):
 *  - with `amountMl` (or an empty body) → log a drink
 *  - with `preferences` → save the goal / glass / reminder settings
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const body = await readJsonBody<Record<string, unknown>>(request);

  // --- preferences update
  if (body && body.preferences && typeof body.preferences === "object") {
    const result = await setWaterPreferences(user.id, body.preferences as never);
    if (!result.ok) {
      return jsonError("VALIDATION_ERROR", "تنظیمات آب معتبر نیست.", 422, result.issues);
    }
    const overview = await getWaterOverview(user.id, user.timezone ?? "Asia/Tehran");
    return Response.json({ ok: true, preferences: result.preferences, water: overview });
  }

  // --- log a drink
  const rawAmount = body?.amountMl;
  const overview = await getWaterOverview(user.id, user.timezone ?? "Asia/Tehran");
  const amountMl = rawAmount == null ? overview.glassMl : Number(rawAmount);
  if (!Number.isFinite(amountMl) || amountMl <= 0 || amountMl > 5000) {
    return jsonError("VALIDATION_ERROR", "حجم آب باید بین ۱ تا ۵۰۰۰ میلی‌لیتر باشد.", 422);
  }
  const rawType = body?.beverageType;
  if (rawType !== undefined && !isBeverageType(rawType)) {
    return jsonError("VALIDATION_ERROR", "نوع نوشیدنی معتبر نیست.", 422);
  }
  const beverageType = isBeverageType(rawType) ? rawType : "water";
  const loggedAt = typeof body?.loggedAt === "string" ? new Date(body.loggedAt) : new Date();
  if (Number.isNaN(loggedAt.getTime())) {
    return jsonError("VALIDATION_ERROR", "زمان ثبت معتبر نیست.", 422);
  }

  const entry = await logWater(user.id, amountMl, beverageType, loggedAt);
  const updated = await getWaterOverview(user.id, user.timezone ?? "Asia/Tehran");
  return Response.json({ ok: true, entry, water: updated }, { status: 201 });
}

/** GET /api/v1/water — today's water card + the seven-day history. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const overview = await getWaterOverview(user.id, user.timezone ?? "Asia/Tehran");
  return Response.json({ ok: true, water: overview });
}

/** DELETE /api/v1/water — remove the last water entry (undo). */
export async function DELETE(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const url = new URL(request.url);
  const id = url.searchParams.get("id");
  if (!id) return jsonError("VALIDATION_ERROR", "شناسه ثبت لازم است.", 422);
  const removed = await deleteWater(user.id, id);
  if (!removed) return jsonError("NOT_FOUND", "ثبت آب پیدا نشد.", 404);
  const overview = await getWaterOverview(user.id, user.timezone ?? "Asia/Tehran");
  return Response.json({ ok: true, id, water: overview });
}
