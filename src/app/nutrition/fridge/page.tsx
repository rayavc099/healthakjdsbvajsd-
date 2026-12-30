/**
 * P2-T08 — Fridge AI (صفحه مواد موجود / یخچال).
 *
 * سرور کامپوننت: مواد و رسپيها را می‌گیرد و به کلاینت می‌فرستد.
 * تعاملات کلایتی (تکمیل مواد، فیلتر) در FridgeClient اجرا می‌شود.
 */
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/server/auth";
import { listRecipeIngredientFoods, listRecipes } from "@/server/recipe-service";
import { FridgeClient } from "./FridgeClient";

export default async function FridgePage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/nutrition/fridge");

  const [ingredientFoods] = await Promise.all([
    listRecipeIngredientFoods(),
  ]);

  return (
    <FridgeClient
      ingredientFoods={ingredientFoods}
      userId={user.id}
    />
  );
}
