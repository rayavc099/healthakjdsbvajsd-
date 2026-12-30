/**
 * P2-T08 — رستوران (صفحه منوی رستورانی).
 *
 * غذاهای آماده‌ای از دیتابیس مرجع که کاربر می‌تواند مستقیماً به عنوان وعده ثبت کند.
 * اعداد غذا از دیتابیس مرجع خوانده می‌شوند و کلاینت هرگز عددی ایجاد نمی‌کند.
 */
import { redirect } from "next/navigation";
import Link from "next/link";
import { BottomNav, Card, Chip, ScreenHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/auth";
import { getDb } from "@/data/db";
import * as schema from "@/data/schema";
import { and, eq, asc, inArray } from "drizzle-orm";
import { formatFaDateJalali } from "@/lib/fa";
import styles from "./restaurant.module.css";

/** How many foods to show per category on the menu. */
const FOODS_PER_CATEGORY = 3;
/** How many categories to show on the menu. */
const CATEGORY_COUNT = 6;

export default async function RestaurantPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/nutrition/restaurant");

  const db = getDb();

  // Categories that actually have foods.
  const categories = await db
    .select({ category: schema.foodItems.category })
    .from(schema.foodItems)
    .where(eq(schema.foodItems.isActive, true))
    .groupBy(schema.foodItems.category)
    .orderBy(asc(schema.foodItems.category))
    .limit(CATEGORY_COUNT);

  // Load up to FOODS_PER_CATEGORY items per category with their per-100g kcal.
  const menu: Array<{ category: string; foods: Array<{ id: string; nameFa: string; preparationMethod: string | null; verificationStatus: string; isUserOwned: boolean; kcalPer100g: number }> }> = [];

  for (const cat of categories) {
    const foodRows = await db
      .select({
        id: schema.foodItems.id,
        nameFa: schema.foodItems.nameFa,
        preparationMethod: schema.foodItems.preparationMethod,
        verificationStatus: schema.foodItems.verificationStatus,
        ownerUserId: schema.foodItems.ownerUserId,
      })
      .from(schema.foodItems)
      .where(
        and(
          eq(schema.foodItems.isActive, true),
          eq(schema.foodItems.category, cat.category),
        ),
      )
      .orderBy(asc(schema.foodItems.nameFa))
      .limit(FOODS_PER_CATEGORY);

    if (foodRows.length === 0) continue;

    const foodIds = foodRows.map((f) => f.id);
    const nutrientRows = await db
      .select({
        foodItemId: schema.foodNutrients.foodItemId,
        amountPer100g: schema.foodNutrients.amountPer100g,
      })
      .from(schema.foodNutrients)
      .where(
        and(
          inArray(schema.foodNutrients.foodItemId, foodIds),
          eq(schema.foodNutrients.nutrientKey, "energy_kcal"),
        ),
      );
    const kcalByFood = new Map(
      nutrientRows.map((n) => [n.foodItemId, Number(n.amountPer100g)]),
    );

    menu.push({
      category: cat.category,
      foods: foodRows.map((f) => ({
        id: f.id,
        nameFa: f.nameFa,
        preparationMethod: f.preparationMethod,
        verificationStatus: f.verificationStatus,
        isUserOwned: f.ownerUserId != null,
        kcalPer100g: kcalByFood.get(f.id) ?? 0,
      })),
    });
  }

  return (
    <>
      <ScreenHeader
        title="منوی رستوران"
        subtitle={`${formatFaDateJalali(new Date())} · غذاهای آماده از دیتابیس مرجع`}
      />
      <main className={styles.main}>
        <p className={styles.intro}>
          غذا را از منو انتخاب کنید و به وعده امروز خود اضافه کنید. اعداد غذایی
          همیشه از دیتابیس مرجع محاسبه می‌شوند — هرگز از سمت کلاینت قبول نمی‌شوند.
        </p>

        {menu.length === 0 ? (
          <Card soft className={styles.empty}>
            <p className={styles.emptyTitle}>غذاهایی در منو پیدا نشد.</p>
          </Card>
        ) : (
          <>
            {menu.map((row) => (
              <section key={row.category} className={styles.categorySection}>
                <h2 className={styles.categoryTitle}>{row.category}</h2>
                <ul className={styles.foodGrid}>
                  {row.foods.map((food) => (
                    <li key={food.id} className={styles.foodCard}>
                      <Card className={styles.card}>
                        <div className={styles.foodHead}>
                          <div>
                            <h3 className={styles.foodName}>{food.nameFa}</h3>
                            {food.preparationMethod && (
                              <p className={styles.foodMethod}>{food.preparationMethod}</p>
                            )}
                          </div>
                          <Chip tone="mint">
                            {Math.round(food.kcalPer100g)} kcal / ۱۰۰ گرم
                          </Chip>
                        </div>
                        <div className={styles.foodMeta}>
                          <span className={styles.metaItem}>
                            <span className={styles.metaLabel}>برتر:</span>{" "}
                            {food.verificationStatus}
                          </span>
                          {food.isUserOwned && (
                            <span className={styles.metaItem}>
                              <span className={styles.metaLabel}>مالک:</span>
                              شما
                            </span>
                          )}
                        </div>
                        <div className={styles.foodActions}>
                          <Link
                            href={`/nutrition/foods/${food.id}`}
                            className={styles.detailLink}
                          >
                            جزئیات غذا
                          </Link>
                          <button
                            className={styles.addButton}
                            onClick={() => {
                              if (typeof window !== "undefined") {
                                sessionStorage.setItem(
                                  "restaurant_selected_food",
                                  JSON.stringify({
                                    id: food.id,
                                    name: food.nameFa,
                                    kcalPer100g: food.kcalPer100g,
                                  }),
                                );
                              }
                              window.location.href =
                                "/nutrition?add_food=" + encodeURIComponent(food.id);
                            }}
                          >
                            افزودن به وعده
                          </button>
                        </div>
                      </Card>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </>
        )}
      </main>
      <BottomNav active="nutrition" />
    </>
  );
}
