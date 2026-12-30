import { and, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/data/db";
import { foodItems, mealLogItems, mealLogs } from "@/data/schema";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";

/**
 * GET /api/v1/foods/frequent?limit=20
 * The user's most-logged foods (Smart Food Memory, simple version).
 * Counts only the user's own meals; reference foods stay separate.
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const url = new URL(request.url);
  const limitRaw = url.searchParams.get("limit");
  const limit = limitRaw == null ? 20 : Number(limitRaw);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return jsonError("VALIDATION_ERROR", "حد باید عدد صحیح بین ۱ و ۱۰۰ باشد.", 422);
  }

  const db = getDb();
  const rows = await db
    .select({
      foodItemId: mealLogItems.foodItemId,
      customNameFa: mealLogItems.customNameFa,
      times: sql<number>`count(*)`,
      lastLoggedAt: sql<number>`max(${mealLogs.loggedAt})`,
    })
    .from(mealLogItems)
    .innerJoin(mealLogs, eq(mealLogs.id, mealLogItems.mealLogId))
    .where(and(eq(mealLogs.userId, user.id), sql`${mealLogItems.foodItemId} is not null`))
    .groupBy(mealLogItems.foodItemId, mealLogItems.customNameFa)
    .orderBy(desc(sql`count(*)`), desc(sql`max(${mealLogs.loggedAt})`))
    .limit(limit);

  const items = await Promise.all(
    rows.map(async (row) => {
      if (!row.foodItemId) {
        return { id: null, nameFa: row.customNameFa ?? "غذای بدون نام", times: Number(row.times) };
      }
      const [item] = await db
        .select({
          id: foodItems.id,
          nameFa: foodItems.nameFa,
          nameEn: foodItems.nameEn,
          category: foodItems.category,
          verificationStatus: foodItems.verificationStatus,
        })
        .from(foodItems)
        .where(eq(foodItems.id, row.foodItemId))
        .limit(1);
      return {
        id: row.foodItemId,
        nameFa: item?.nameFa ?? row.customNameFa ?? "غذای حذف‌شده",
        nameEn: item?.nameEn ?? null,
        category: item?.category ?? null,
        verificationStatus: item?.verificationStatus ?? null,
        times: Number(row.times),
      };
    }),
  );

  return Response.json({ ok: true, count: items.length, items });
}
