/**
 * P2-T02 — the recipe card.
 *
 * Everything numeric here comes from the server: the kcal of one serving is
 * the sum of the recipe's reference foods, divided by the number of
 * servings. The two actions («ثبت به‌عنوان وعده» and «افزودن به برنامه»)
 * send only the recipe id, the meal slot and the number of servings — never
 * a number the client could invent.
 */
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { BottomNav, Card, Chip, ScreenHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/auth";
import { availability, getRecipe } from "@/server/recipe-service";import { getUserAllergies } from "@/server/profile-service";
import {
  ALLERGENS_FA,
  DIET_TAGS_FA,
  DIFFICULTY_FA,
  matchUserAllergens,
  type RecipeAllergen,
  type RecipeDietTag,
  type RecipeDifficulty,
} from "@/lib/recipe";
import { formatFaNumber } from "@/lib/fa";
import { RecipeActions } from "./RecipeActions";
import { AvailabilityPanel } from "./AvailabilityPanel";
import styles from "../recipes.module.css";

export default async function RecipeDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=/recipes`);

  const { id } = await params;
  const recipe = await getRecipe(id);
  if (!recipe) notFound();

  const userAllergens = matchUserAllergens(await getUserAllergies(user.id));
  const conflicts = recipe.allergens.filter((a) => userAllergens.includes(a));
  const hasNutrition = recipe.total.kcal > 0;

  return (
    <>
      <ScreenHeader title={recipe.titleFa} subtitle={recipe.titleEn ?? undefined}>
        <Link href="/recipes" className={styles.backLink}>
          بازگشت به کتابخانه
        </Link>
      </ScreenHeader>

      <main className={styles.main}>
        <Card className={styles.heroCard}>
          <div className={styles.heroPhotoWrap}>
            {recipe.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={recipe.imageUrl}
                alt={recipe.titleFa}
                className={styles.heroPhoto}
                width={1000}
                height={1000}
              />
            ) : (
              <div className={styles.photoPlaceholder} aria-hidden="true" />
            )}
          </div>

          <div className={styles.heroBody}>
            {recipe.descriptionFa ? (
              <p className={styles.heroDescription}>{recipe.descriptionFa}</p>
            ) : null}

            <dl className={styles.facts}>
              <div className={styles.fact}>
                <dt>کالری هر پرس</dt>
                <dd>{hasNutrition ? `${formatFaNumber(recipe.perServing.kcal)} کیلوکالری` : "نامشخص"}</dd>
              </div>
              <div className={styles.fact}>
                <dt>کل رسپی</dt>
                <dd>{hasNutrition ? `${formatFaNumber(recipe.total.kcal)} کیلوکالری` : "نامشخص"}</dd>
              </div>
              <div className={styles.fact}>
                <dt>پروتئین</dt>
                <dd>{hasNutrition ? `${formatFaNumber(recipe.perServing.proteinG)} گرم` : "نامشخص"}</dd>
              </div>
              <div className={styles.fact}>
                <dt>کربوهیدرات</dt>
                <dd>{hasNutrition ? `${formatFaNumber(recipe.perServing.carbsG)} گرم` : "نامشخص"}</dd>
              </div>
              <div className={styles.fact}>
                <dt>چربی</dt>
                <dd>{hasNutrition ? `${formatFaNumber(recipe.perServing.fatG)} گرم` : "نامشخص"}</dd>
              </div>
              <div className={styles.fact}>
                <dt>فیبر</dt>
                <dd>{hasNutrition ? `${formatFaNumber(recipe.perServing.fiberG)} گرم` : "نامشخص"}</dd>
              </div>
              <div className={styles.fact}>
                <dt>زمان آماده‌سازی</dt>
                <dd>{recipe.prepMinutes != null ? `${formatFaNumber(recipe.prepMinutes)} دقیقه` : "—"}</dd>
              </div>
              <div className={styles.fact}>
                <dt>زمان پخت</dt>
                <dd>{recipe.cookMinutes != null ? `${formatFaNumber(recipe.cookMinutes)} دقیقه` : "—"}</dd>
              </div>
              <div className={styles.fact}>
                <dt>سختی</dt>
                <dd>
                  {recipe.difficulty ? DIFFICULTY_FA[recipe.difficulty as RecipeDifficulty] : "—"}
                </dd>
              </div>
              <div className={styles.fact}>
                <dt>تعداد پرس</dt>
                <dd>{formatFaNumber(recipe.servings)}</dd>
              </div>
            </dl>

            {!hasNutrition ? (
              <p className={styles.warning}>
                ارزش غذایی این رسپی از دیتابیس مرجع محاسبه نشد؛ عددی ساختگی نشان نمی‌دهیم.
              </p>
            ) : null}

            <div className={styles.chipRow}>
              {recipe.dietTags.map((tag) => (
                <Chip key={tag} tone="mint">
                  {DIET_TAGS_FA[tag as RecipeDietTag] ?? tag}
                </Chip>
              ))}
            </div>

            {recipe.allergens.length > 0 ? (
              <div className={styles.chipRow}>
                {recipe.allergens.map((allergen) => (
                  <Chip
                    key={allergen}
                    tone={conflicts.includes(allergen) ? "coral" : "warm"}
                  >
                    حاوی {ALLERGENS_FA[allergen as RecipeAllergen]}
                  </Chip>
                ))}
              </div>
            ) : null}

            {conflicts.length > 0 ? (
              <p className={styles.danger} role="alert">
                <strong>هشدار:</strong> این رسپی با حساسیت‌های ثبت‌شدهٔ شما ناسازگار است (
                {conflicts.map((a) => ALLERGENS_FA[a as RecipeAllergen]).join("، ")}).
              </p>
            ) : null}

            <RecipeActions recipeId={recipe.id} recipeTitle={recipe.titleFa} />
          </div>
        </Card>

        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>مواد لازم</h2>
          <Card>
            <ul className={styles.ingredientList}>
              {recipe.ingredients.map((ingredient) => (
                <li key={ingredient.foodItemId} className={styles.ingredientRow}>
                  <span className={styles.ingredientName}>{ingredient.ingredientNameFa}</span>
                  <span className={styles.ingredientAmount}>
                    {formatFaNumber(ingredient.amountGrams)} گرم
                  </span>
                </li>
              ))}
            </ul>
            {recipe.substitutes.length > 0 ? (
              <div className={styles.substitutes}>
                <h3 className={styles.substitutesTitle}>جایگزین‌ها</h3>
                <ul className={styles.ingredientList}>
                  {recipe.substitutes.map((substitute, index) => (
                    <li key={`${substitute.ingredientNameFa}-${index}`} className={styles.ingredientRow}>
                      <span className={styles.ingredientName}>
                        {substitute.ingredientNameFa} → {substitute.nameFa}
                      </span>
                      <span className={styles.ingredientAmount}>
                        {substitute.amountGrams != null
                          ? `${formatFaNumber(substitute.amountGrams)} گرم`
                          : "به مقدار لازم"}
                      </span>
                    </li>
                  ))}
                </ul>
                {recipe.substitutes.some((s) => s.noteFa) ? (
                  <ul className={styles.substituteNotes}>
                    {recipe.substitutes
                      .filter((s) => s.noteFa)
                      .map((substitute, index) => (
                        <li key={`note-${index}`}>{substitute.noteFa}</li>
                      ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </Card>
        </section>

        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>مراحل آماده‌سازی</h2>
          <ol className={styles.steps}>
            {recipe.steps.map((step) => (
              <li key={step.stepOrder} className={styles.step}>
                <div className={styles.stepMarker} aria-hidden="true">
                  {formatFaNumber(step.stepOrder)}
                </div>
                <div className={styles.stepBody}>
                  {step.titleFa ? <h3 className={styles.stepTitle}>{step.titleFa}</h3> : null}
                  <p className={styles.stepText}>{step.bodyFa}</p>
                  {step.durationMinutes != null ? (
                    <span className={styles.stepDuration}>
                      ⏱ {formatFaNumber(step.durationMinutes)} دقیقه
                    </span>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>مواد موجود شما</h2>
          <AvailabilityPanel
            ingredients={recipe.ingredients.map((ingredient) => ({
              foodItemId: ingredient.foodItemId,
              nameFa: ingredient.ingredientNameFa,
              amountGrams: ingredient.amountGrams,
            }))}
          />
        </section>
      </main>
      <BottomNav active="nutrition" />
    </>
  );
}
