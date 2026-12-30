/**
 * P2-T04 — the smart shopping list screen.
 *
 * The list is built from the week's plan: one line per food, grouped by
 * category in shopping order, with what the user has at home subtracted.
 */
import { redirect } from "next/navigation";
import Link from "next/link";
import { BottomNav, ScreenHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/auth";
import { getPantry, getShoppingList } from "@/server/shopping-list-service";
import { listRecipeIngredientFoods } from "@/server/recipe-service";
import { formatJalaliDate, isValidIsoDate, jalaliWeekStartIso } from "@/lib/meal-plan";
import { ShoppingListClient } from "./ShoppingListClient";
import { PantryPanel } from "./PantryPanel";
import styles from "./shopping-list.module.css";

export default async function ShoppingListPage({
  searchParams,
}: {
  searchParams: Promise<{ week?: string | string[] }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/shopping-list");

  const params = await searchParams;
  const raw = Array.isArray(params.week) ? params.week[0] : params.week;
  const requested = raw && isValidIsoDate(raw) ? raw : new Date().toISOString().slice(0, 10);
  const startDate = jalaliWeekStartIso(requested);

  const [list, pantry, ingredientFoods] = await Promise.all([
    getShoppingList(user.id, requested),
    getPantry(user.id),
    listRecipeIngredientFoods(),
  ]);

  return (
    <>
      <ScreenHeader
        title="فهرست خرید"
        subtitle={`${formatJalaliDate(list.startDate)} تا ${formatJalaliDate(list.endDate)} · از برنامهٔ همین هفته`}
      >
        <Link href="/plans" className={styles.headerLink}>
          برنامهٔ هفته
        </Link>
      </ScreenHeader>
      <main className={styles.main}>
        <PantryPanel items={pantry} options={ingredientFoods} />
        <ShoppingListClient list={list} />
      </main>
      <BottomNav active="nutrition" />
    </>
  );
}
