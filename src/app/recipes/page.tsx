/**
 * P2-T02 — the recipe library screen.
 *
 * The filters are plain URL parameters, so the page works without any client
 * JavaScript and the user can share a filtered view. Everything the user sees
 * about a recipe's nutrition comes from the server, which computes it from
 * the reference foods on every request.
 */
import { redirect } from "next/navigation";
import Link from "next/link";
import { BottomNav, Card, Chip, ScreenHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/auth";
import { listRecipeIngredientFoods, listRecipes } from "@/server/recipe-service";
import {
  DIET_TAGS_FA,
  DIFFICULTY_FA,
  RECIPE_DIFFICULTIES,
  RECIPE_DIET_TAGS,
  type RecipeDifficulty,
  type RecipeDietTag,
} from "@/lib/recipe";
import { formatFaNumber } from "@/lib/fa";
import { RecipeFilters } from "./RecipeFilters";
import styles from "./recipes.module.css";

interface SearchParams {
  dietTag?: string | string[];
  difficulty?: string | string[];
  maxMinutes?: string | string[];
  maxKcalPerServing?: string | string[];
  have?: string | string[];
  maxMissing?: string | string[];
}

function first(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

function list(value: string | string[] | undefined): string[] {
  if (Array.isArray(value)) return value.flatMap((v) => v.split(",")).map((v) => v.trim()).filter(Boolean);
  return (value ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
}

function numberOrNull(value: string): number | null {
  if (!value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export default async function RecipesPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/recipes");

  const params = await searchParams;
  const dietTag = first(params.dietTag);
  const difficulty = first(params.difficulty);
  const maxMinutes = numberOrNull(first(params.maxMinutes));
  const maxKcalPerServing = numberOrNull(first(params.maxKcalPerServing));
  const have = list(params.have);
  const maxMissingRaw = first(params.maxMissing);
  const maxMissing = maxMissingRaw.trim() === "" ? null : numberOrNull(maxMissingRaw);

  const [recipes, ingredientFoods] = await Promise.all([
    listRecipes({
      dietTag: RECIPE_DIET_TAGS.includes(dietTag as never) ? dietTag : null,
      difficulty: RECIPE_DIFFICULTIES.includes(difficulty as never) ? difficulty : null,
      maxMinutes,
      maxKcalPerServing,
      availableFoodIds: have.length > 0 ? have : null,
      maxMissingIngredients: maxMissing,
    }),
    listRecipeIngredientFoods(),
  ]);

  return (
    <>
      <ScreenHeader
        title="کتابخانه رسپی"
        subtitle={`${formatFaNumber(recipes.length)} رسپی · ارزش غذایی از دیتابیس مرجع محاسبه می‌شود`}
      />
      <main className={styles.main}>
        <RecipeFilters
          ingredientFoods={ingredientFoods}
          selected={{
            dietTag,
            difficulty,
            maxMinutes: first(params.maxMinutes),
            maxKcalPerServing: first(params.maxKcalPerServing),
            have,
            maxMissing: maxMissingRaw,
          }}
        />

        {recipes.length === 0 ? (
          <Card soft className={styles.empty}>
            <p className={styles.emptyTitle}>رسپی‌ای با این فیلترها پیدا نشد.</p>
            <p className={styles.emptyBody}>
              یکی از فیلترها را باز کنید یا «پاک کردن فیلترها» را بزنید.
            </p>
          </Card>
        ) : (
          <ul className={styles.grid}>
            {recipes.map((recipe) => (
              <li key={recipe.id}>
                <Link href={`/recipes/${recipe.id}`} className={styles.cardLink}>
                  <Card className={styles.recipeCard}>
                    <div className={styles.photoWrap}>
                      {recipe.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={recipe.imageUrl}
                          alt={recipe.titleFa}
                          className={styles.photo}
                          loading="lazy"
                          width={1000}
                          height={1000}
                        />
                      ) : (
                        <div className={styles.photoPlaceholder} aria-hidden="true" />
                      )}
                      {recipe.difficulty ? (
                        <span className={styles.difficultyBadge}>
                          {DIFFICULTY_FA[recipe.difficulty as RecipeDifficulty]}
                        </span>
                      ) : null}
                    </div>

                    <h2 className={styles.recipeTitle}>{recipe.titleFa}</h2>
                    {recipe.descriptionFa ? (
                      <p className={styles.recipeDescription}>{recipe.descriptionFa}</p>
                    ) : null}

                    <div className={styles.recipeMeta}>
                      <span className={styles.metaItem}>
                        <strong>{formatFaNumber(recipe.perServing.kcal)}</strong> کالری در هر پرس
                      </span>
                      {recipe.totalMinutes != null ? (
                        <span className={styles.metaItem}>
                          {formatFaNumber(recipe.totalMinutes)} دقیقه
                        </span>
                      ) : null}
                      <span className={styles.metaItem}>
                        {formatFaNumber(recipe.servings)} پرس
                      </span>
                    </div>

                    <div className={styles.chipRow}>
                      {recipe.dietTags.slice(0, 3).map((tag) => (
                        <Chip key={tag} tone="mint">
                          {DIET_TAGS_FA[tag as RecipeDietTag] ?? tag}
                        </Chip>
                      ))}
                      {recipe.dietTags.length > 3 ? (
                        <Chip>+{formatFaNumber(recipe.dietTags.length - 3)}</Chip>
                      ) : null}
                    </div>
                  </Card>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </main>
      <BottomNav active="nutrition" />
    </>
  );
}
