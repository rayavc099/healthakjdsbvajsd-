/**
 * P2-T01 — recipe service.
 *
 * Reads recipes from the database and computes their nutrition ON DEMAND from
 * the reference foods (spec 5.7 / 16.1). Nothing about a recipe's kcal is
 * stored, so a correction to `food_nutrients` immediately corrects every
 * recipe that uses that food.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/data/db";
import * as schema from "@/data/schema";
import {
  computeRecipeNutrition,
  filterRecipes,
  type NutrientSet,
  type RecipeAllergen,
  type RecipeDietTag,
  type RecipeDifficulty,
  type RecipeFilterInput,
  type RecipeIngredient,
  type RecipeSubstitute,
} from "@/lib/recipe";
import { isMealType, MEAL_TYPES } from "@/lib/meal";
import { createMeal, type MealResult, type MealView } from "./meal-service";

const CORE_NUTRIENTS = ["energy_kcal", "protein_g", "carbs_g", "fat_g", "fiber_g"] as const;

/** The shape the API returns for a recipe in the library. */
export interface RecipeSummary {
  id: string;
  titleFa: string;
  titleEn: string | null;
  descriptionFa: string | null;
  imageUrl: string | null;
  prepMinutes: number | null;
  cookMinutes: number | null;
  totalMinutes: number | null;
  difficulty: RecipeDifficulty | null;
  servings: number;
  dietTags: RecipeDietTag[];
  allergens: RecipeAllergen[];
  /** Nutrition of ONE serving, computed from the reference database. */
  perServing: NutrientSet;
  /** Nutrition of the whole recipe (all servings). */
  total: NutrientSet;
  ingredientCount: number;
  stepCount: number;
}

export interface RecipeDetail extends RecipeSummary {
  ingredients: Array<RecipeIngredient & { foodNameFa: string; foodVerificationStatus: string | null }>;
  substitutes: RecipeSubstitute[];
  steps: Array<{ stepOrder: number; titleFa: string | null; bodyFa: string; durationMinutes: number | null }>;
  costEstimateToman: number | null;
  sourceKind: string;
  status: string;
}

/** Internal, fully-hydrated recipe used by the filters. */
interface HydratedRecipe extends RecipeDetail {
  ingredients: Array<RecipeIngredient & { foodNameFa: string; foodVerificationStatus: string | null }>;
}

/** Load the per-100 g nutrients of a set of reference foods in one query. */
async function loadNutrients(
  foodIds: string[],
): Promise<Map<string, NutrientSet>> {
  const db = getDb();
  const map = new Map<string, NutrientSet>();
  if (foodIds.length === 0) return map;

  const rows = await db
    .select({
      foodItemId: schema.foodNutrients.foodItemId,
      nutrientKey: schema.foodNutrients.nutrientKey,
      amountPer100g: schema.foodNutrients.amountPer100g,
    })
    .from(schema.foodNutrients)
    .where(
      and(
        inArray(schema.foodNutrients.foodItemId, foodIds),
        inArray(schema.foodNutrients.nutrientKey, [...CORE_NUTRIENTS]),
      ),
    );

  for (const foodId of foodIds) {
    map.set(foodId, { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 });
  }
  for (const row of rows) {
    const set = map.get(row.foodItemId);
    if (!set) continue;
    switch (row.nutrientKey) {
      case "energy_kcal":
        set.kcal = row.amountPer100g;
        break;
      case "protein_g":
        set.proteinG = row.amountPer100g;
        break;
      case "carbs_g":
        set.carbsG = row.amountPer100g;
        break;
      case "fat_g":
        set.fatG = row.amountPer100g;
        break;
      case "fiber_g":
        set.fiberG = row.amountPer100g;
        break;
      default:
        break;
    }
  }
  return map;
}

function parseJsonArray(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((v) => typeof v === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Hydrate every published recipe with its ingredients, steps, substitutes and
 * computed nutrition.
 */
export async function loadRecipes(options: { status?: string } = {}): Promise<HydratedRecipe[]> {
  const db = getDb();
  const status = options.status ?? "published";

  const recipeRows = await db
    .select()
    .from(schema.recipes)
    .where(eq(schema.recipes.status, status))
    .orderBy(asc(schema.recipes.titleFa));
  if (recipeRows.length === 0) return [];

  const recipeIds = recipeRows.map((r) => r.id);

  const ingredientRows = await db
    .select()
    .from(schema.recipeIngredients)
    .where(inArray(schema.recipeIngredients.recipeId, recipeIds))
    .orderBy(asc(schema.recipeIngredients.sortOrder));

  const stepRows = await db
    .select()
    .from(schema.recipeSteps)
    .where(inArray(schema.recipeSteps.recipeId, recipeIds))
    .orderBy(asc(schema.recipeSteps.stepOrder));

  const substituteRows = await db
    .select()
    .from(schema.recipeSubstitutes)
    .where(inArray(schema.recipeSubstitutes.recipeId, recipeIds))
    .orderBy(asc(schema.recipeSubstitutes.sortOrder));

  // Reference food names for the ingredient list.
  const foodIds = [...new Set(ingredientRows.map((i) => i.foodItemId).filter((v): v is string => Boolean(v)))];
  const foodRows = foodIds.length
    ? await db
        .select({
          id: schema.foodItems.id,
          nameFa: schema.foodItems.nameFa,
          verificationStatus: schema.foodItems.verificationStatus,
        })
        .from(schema.foodItems)
        .where(inArray(schema.foodItems.id, foodIds))
    : [];
  const foodById = new Map(foodRows.map((f) => [f.id, f]));

  const nutrients = await loadNutrients(foodIds);

  const ingredientsByRecipe = new Map<string, HydratedRecipe["ingredients"]>();
  for (const row of ingredientRows) {
    if (!row.foodItemId) continue;
    const food = foodById.get(row.foodItemId);
    const list = ingredientsByRecipe.get(row.recipeId) ?? [];
    list.push({
      foodItemId: row.foodItemId,
      ingredientNameFa: row.ingredientNameFa,
      amountGrams: row.amountGrams ?? 0,
      notes: row.notes,
      foodNameFa: food?.nameFa ?? row.ingredientNameFa,
      foodVerificationStatus: food?.verificationStatus ?? null,
    });
    ingredientsByRecipe.set(row.recipeId, list);
  }

  const stepsByRecipe = new Map<string, RecipeDetail["steps"]>();
  for (const row of stepRows) {
    const list = stepsByRecipe.get(row.recipeId) ?? [];
    list.push({
      stepOrder: row.stepOrder,
      titleFa: row.titleFa,
      bodyFa: row.bodyFa,
      durationMinutes: row.durationMinutes,
    });
    stepsByRecipe.set(row.recipeId, list);
  }

  const substitutesByRecipe = new Map<string, RecipeSubstitute[]>();
  for (const row of substituteRows) {
    const list = substitutesByRecipe.get(row.recipeId) ?? [];
    list.push({
      ingredientNameFa: row.ingredientNameFa,
      foodItemId: row.foodItemId,
      nameFa: row.nameFa,
      amountGrams: row.amountGrams,
      noteFa: row.noteFa,
    });
    substitutesByRecipe.set(row.recipeId, list);
  }

  const per100gByFoodId: Record<string, NutrientSet> = {};
  for (const [foodId, set] of nutrients) per100gByFoodId[foodId] = set;

  const hydrated: HydratedRecipe[] = [];
  for (const row of recipeRows) {
    const ingredients = ingredientsByRecipe.get(row.id) ?? [];
    const per100g: Record<string, NutrientSet> = {};
    for (const ing of ingredients) {
      const set = per100gByFoodId[ing.foodItemId];
      if (set) per100g[ing.foodItemId] = set;
    }

    let nutrition = {
      total: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 },
      perServing: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 },
      servings: row.servings,
    };
    try {
      nutrition = computeRecipeNutrition({
        servings: row.servings,
        ingredients: ingredients.map((i) => ({
          foodItemId: i.foodItemId,
          ingredientNameFa: i.ingredientNameFa,
          amountGrams: i.amountGrams,
        })),
        per100gByFoodId: per100g,
      });
    } catch {
      // A recipe whose reference food is missing keeps zero nutrition rather
      // than inventing a number. The API reports `hasNutrition: false`.
      nutrition = { ...nutrition, servings: row.servings };
    }

    hydrated.push({
      id: row.id,
      titleFa: row.titleFa,
      titleEn: row.titleEn,
      descriptionFa: row.descriptionFa,
      imageUrl: row.imageUrl,
      prepMinutes: row.prepMinutes,
      cookMinutes: row.cookMinutes,
      totalMinutes:
        row.prepMinutes != null || row.cookMinutes != null
          ? (row.prepMinutes ?? 0) + (row.cookMinutes ?? 0)
          : null,
      difficulty: (row.difficulty as RecipeDifficulty | null) ?? null,
      servings: row.servings,
      dietTags: parseJsonArray(row.dietTagsJson) as RecipeDietTag[],
      allergens: parseJsonArray(row.allergensJson) as RecipeAllergen[],
      perServing: nutrition.perServing,
      total: nutrition.total,
      ingredientCount: ingredients.length,
      stepCount: (stepsByRecipe.get(row.id) ?? []).length,
      ingredients,
      substitutes: substitutesByRecipe.get(row.id) ?? [],
      steps: stepsByRecipe.get(row.id) ?? [],
      costEstimateToman: row.costEstimateToman,
      sourceKind: row.sourceKind,
      status: row.status,
    });
  }

  return hydrated;
}

/** The recipe library, with the spec's filters applied. */
export async function listRecipes(
  filter: RecipeFilterInput = {},
): Promise<RecipeSummary[]> {
  const recipes = await loadRecipes();
  const filtered = filterRecipes(recipes, filter);
  return filtered.map(toSummary);
}

/**
 * The distinct reference foods that appear as recipe ingredients.
 *
 * The library's «مواد موجود» filter needs to offer the user the foods that
 * actually matter for recipes — not the whole 219-item food database.
 */
export async function listRecipeIngredientFoods(): Promise<
  Array<{ id: string; nameFa: string }>
> {
  const db = getDb();
  const rows = await db
    .selectDistinct({
      id: schema.foodItems.id,
      nameFa: schema.foodItems.nameFa,
    })
    .from(schema.recipeIngredients)
    .innerJoin(schema.foodItems, eq(schema.foodItems.id, schema.recipeIngredients.foodItemId))
    .orderBy(asc(schema.foodItems.nameFa));
  return rows;
}

export async function getRecipe(id: string): Promise<RecipeDetail | null> {
  const recipes = await loadRecipes({ status: "published" });
  const found = recipes.find((r) => r.id === id);
  if (found) return found;

  // Draft recipes are still readable by id (the admin preview needs them).
  const drafts = await loadRecipes({ status: "draft" });
  return drafts.find((r) => r.id === id) ?? null;
}

/** How many of the recipe's ingredients the user has at home. */
export function availability(recipe: RecipeDetail, availableFoodIds: readonly string[]) {
  const available = new Set(availableFoodIds);
  const have = recipe.ingredients.filter((i) => available.has(i.foodItemId));
  const missing = recipe.ingredients.filter((i) => !available.has(i.foodItemId));
  return {
    haveCount: have.length,
    missingCount: missing.length,
    totalCount: recipe.ingredients.length,
    missing: missing.map((i) => ({
      foodItemId: i.foodItemId,
      nameFa: i.ingredientNameFa,
      amountGrams: i.amountGrams,
    })),
  };
}

/**
 * Log a recipe as a real meal (P2-T02 — «ثبت به‌عنوان وعده»).
 *
 * The client's job is only to say WHICH recipe and HOW MANY portions; the
 * grams come from the recipe and the nutrition is computed by the same meal
 * pipeline that serves every other meal, from `food_nutrients`. No number is
 * ever accepted from the client.
 *
 * A «پرس» is ONE PORTION of the dish — the recipe's own serving size. The
 * recipe's ingredients are stored for the WHOLE dish, so they are first
 * divided by the recipe's serving count: one portion of عدسی is a quarter
 * of the recipe's 250 g of lentils, exactly as the card shows per serving.
 */
export async function logRecipeAsMeal(
  userId: string,
  recipeId: string,
  options: {
    mealType: string;
    servings?: number | null;
    loggedAt?: string | null;
    notes?: string | null;
  },
): Promise<MealResult<MealView>> {
  if (!isMealType(options.mealType)) {
    return {
      ok: false,
      code: "VALIDATION_ERROR",
      messageFa: `نوع وعده باید یکی از این‌ها باشد: ${MEAL_TYPES.join("، ")}.`,
    };
  }
  const servings = options.servings == null ? 1 : Number(options.servings);
  if (!Number.isFinite(servings) || servings <= 0) {
    return { ok: false, code: "VALIDATION_ERROR", messageFa: "تعداد پرس باید عددی مثبت باشد." };
  }

  const recipe = await getRecipe(recipeId);
  if (!recipe) {
    return { ok: false, code: "NOT_FOUND", messageFa: "رسپی پیدا نشد." };
  }
  if (recipe.ingredients.length === 0) {
    return {
      ok: false,
      code: "VALIDATION_ERROR",
      messageFa: "این رسپی ماده‌ای برای ثبت ندارد.",
    };
  }

  const recipeServings = recipe.servings > 0 ? recipe.servings : 1;
  const items = recipe.ingredients.map((ingredient) => ({
    foodItemId: ingredient.foodItemId,
    // The whole recipe's grams → one portion's grams → the portions asked for.
    quantity: (ingredient.amountGrams / recipeServings) * servings,
    unit: "g",
  }));

  return createMeal(userId, {
    mealType: options.mealType,
    source: "recipe",
    notes: options.notes ?? recipe.titleFa,
    loggedAt: options.loggedAt ?? undefined,
    items,
  });
}

function toSummary(recipe: HydratedRecipe): RecipeSummary {
  return {
    id: recipe.id,
    titleFa: recipe.titleFa,
    titleEn: recipe.titleEn,
    descriptionFa: recipe.descriptionFa,
    imageUrl: recipe.imageUrl,
    prepMinutes: recipe.prepMinutes,
    cookMinutes: recipe.cookMinutes,
    totalMinutes: recipe.totalMinutes,
    difficulty: recipe.difficulty,
    servings: recipe.servings,
    dietTags: recipe.dietTags,
    allergens: recipe.allergens,
    perServing: recipe.perServing,
    total: recipe.total,
    ingredientCount: recipe.ingredientCount,
    stepCount: recipe.stepCount,
  };
}
