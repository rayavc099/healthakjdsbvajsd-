import { redirect } from "next/navigation";
import Link from "next/link";
import { BottomNav, ScreenHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/auth";
import { listFoodCategories } from "@/server/food-service";
import { getMealsByDay } from "@/server/meal-service";
import { todayInTimeZone } from "@/lib/meal";
import { formatFaDateJalali } from "@/lib/fa";
import { FoodSearch } from "./FoodSearch";
import { TodayMeals } from "./TodayMeals";
import styles from "./nutrition.module.css";

/**
 * Nutrition tab (P1-T04 + P1-T05): today's meals, Persian food search, and
 * the entry point for logging a meal.
 */
export default async function NutritionPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/nutrition");

  const timeZone = user.timezone ?? "Asia/Tehran";
  const [categories, meals] = await Promise.all([
    listFoodCategories(),
    getMealsByDay(user.id, todayInTimeZone(timeZone), timeZone),
  ]);

  return (
    <>
      <ScreenHeader
        title="تغذیه"
        subtitle={`${formatFaDateJalali(new Date())} · جست‌وجو در دیتابیس غذای مرجع`}
      />
      <main className={styles.main}>
        <div className={styles.linkRow}>
          <Link href="/nutrition/barcode" className={styles.recipeLink}>
            <span className={styles.recipeLinkTitle}>ثبت با بارکد</span>
            <span className={styles.recipeLinkBody}>
              بارکد محصول را با دوربین اسکن کنید یا دستی وارد کنید — برچسب تغذیه و
              آلرژن‌ها از پایگاه دادهٔ داخلی محصولات
            </span>
          </Link>
          <Link href="/nutrition/photo" className={styles.recipeLink}>
            <span className={styles.recipeLinkTitle}>ثبت با تصویر</span>
            <span className={styles.recipeLinkBody}>
              عکس غذا را بردارید، اجزا و مقدارها را اصلاح کنید، بعد اعداد از دیتابیس مرجع حساب و
              ثبت می‌شود
            </span>
          </Link>
          <Link href="/nutrition/voice" className={styles.recipeLink}>
            <span className={styles.recipeLinkTitle}>ثبت صوتی</span>
            <span className={styles.recipeLinkBody}>
              بگویید چه غذا خوردید، اجزاؤها و مقدارها شناسایی می‌شوند، بعد از تأیید، اعداد از
              دیتابیس مرجع ثبت می‌شوند
            </span>
          </Link>
          <Link href="/recipes" className={styles.recipeLink}>
            <span className={styles.recipeLinkTitle}>کتابخانه رسپی</span>
            <span className={styles.recipeLinkBody}>
              ۴۰ رسپی ایرانی با فیلتر زمان، سختی، کالری و مواد موجود — ارزش غذایی از دیتابیس مرجع
            </span>
          </Link>
          <Link href="/nutrition/restaurant" className={styles.recipeLink}>
            <span className={styles.recipeLinkTitle}>منوی رستوران</span>
            <span className={styles.recipeLinkBody}>
              غذاهای آماده از دیتابیس مرجع — انتخاب و ثبت مستقیم به وعده امروز
            </span>
          </Link>
          <Link href="/nutrition/fridge" className={styles.recipeLink}>
            <span className={styles.recipeLinkTitle}>مواد موجود (یخچال)</span>
            <span className={styles.recipeLinkBody}>
              مواد خانه را انتخاب کنید، رسپيهاي سازگار پیشنهاد داده و ثبت می‌شوند
            </span>
          </Link>
          <Link href="/plans" className={styles.recipeLink}>
            <span className={styles.recipeLinkTitle}>برنامه غذایی هفته</span>
            <span className={styles.recipeLinkBody}>
              برنامهٔ جلالی شنبه تا جمعه با جمع کالری و ماکرو هر روز و جایگزینی هم‌کالری
            </span>
          </Link>
          <Link href="/shopping-list" className={styles.recipeLink}>
            <span className={styles.recipeLinkTitle}>فهرست خرید</span>
            <span className={styles.recipeLinkBody}>
              از روی برنامهٔ هفته ساخته می‌شود — مواد ادغام و دسته‌بندی می‌شوند و موجودی خانه
              کم می‌شود
            </span>
          </Link>
        </div>
        <TodayMeals meals={meals} date={todayInTimeZone(timeZone)} />
        <FoodSearch categories={categories} />
      </main>
      <BottomNav active="nutrition" />
    </>
  );
}
