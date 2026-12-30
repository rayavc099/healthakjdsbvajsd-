/**
 * P2-T01 — recipe domain logic (spec 6.1 / 16.1).
 *
 * A recipe's nutrition is ALWAYS the sum of its ingredients, each of which
 * comes from the reference food database, divided by the number of servings
 * (spec 5.7). This module owns:
 *
 *   - the vocabulary (diet tags, allergens, difficulty) and its validation;
 *   - the ingredient → nutrition math, delegated to the health engine so the
 *     recipe numbers and the meal numbers cannot drift apart;
 *   - the library filters (time, difficulty, calories, diet, ingredients on
 *     hand) used by `GET /api/v1/recipes`.
 *
 * AI may propose a recipe's text, but never its numbers: `calculateRecipeNutrition`
 * is the only path to a kcal figure.
 */
import {
  calculateRecipeNutrition,
  type NutrientSet,
  type RecipeIngredientInput,
} from "./health-engine";
import {
  ALLERGENS,
  ALLERGENS_FA as SHARED_ALLERGENS_FA,
  allergenConflicts as sharedAllergenConflicts,
  type Allergen,
} from "./allergens";

export type { NutrientSet };

/** Re-exported from the shared allergen vocabulary — see `src/lib/allergens.ts`. */
export { matchUserAllergens } from "./allergens";

/* ------------------------------------------------------------- vocabulary */

export const RECIPE_DIFFICULTIES = ["easy", "medium", "hard"] as const;
export type RecipeDifficulty = (typeof RECIPE_DIFFICULTIES)[number];

export const RECIPE_DIET_TAGS = [
  "vegetarian",
  "vegan",
  "gluten_free",
  "dairy_free",
  "nut_free",
  "low_sodium",
  "high_protein",
  "low_carb",
  "iranian",
] as const;
export type RecipeDietTag = (typeof RECIPE_DIET_TAGS)[number];

/**
 * The allergen vocabulary is SHARED with the packaged-food database
 * (`src/lib/allergens.ts`): a recipe and a product of the same allergen
 * warn with the same word, and the user's free-text allergies are mapped
 * once. These names stay here so the existing callers keep working.
 */
export const RECIPE_ALLERGENS = ALLERGENS;
export type RecipeAllergen = Allergen;

export const DIET_TAGS_FA: Record<RecipeDietTag, string> = {
  vegetarian: "گیاهی",
  vegan: "وگان",
  gluten_free: "بدون گلوتن",
  dairy_free: "بدون لبنیات",
  nut_free: "بدون مغزها",
  low_sodium: "کم‌نمک",
  high_protein: "پرپروتئین",
  low_carb: "کم‌کربوهیدرات",
  iranian: "ایرانی",
};

export const ALLERGENS_FA: Record<RecipeAllergen, string> = SHARED_ALLERGENS_FA;

export const DIFFICULTY_FA: Record<RecipeDifficulty, string> = {
  easy: "آسان",
  medium: "متوسط",
  hard: "سخت",
};

/**
 * What the nutrition-based diet tags MEAN, so a recipe can never quietly
 * claim a tag its own ingredients contradict.
 *
 * - `high_protein`: at least 15 g of protein in one serving.
 * - `low_carb`: at most 25 g of carbohydrate in one serving.
 */
export const HIGH_PROTEIN_GRAMS_PER_SERVING = 15;
export const LOW_CARB_GRAMS_PER_SERVING = 25;

/* -------------------------------------------------------------- data model */

/** One ingredient of a recipe, always tied to a reference food. */
export interface RecipeIngredient {
  /** Reference food id (`food_*`). Nutrition comes from THIS food only. */
  foodItemId: string;
  /** Persian display name of the ingredient in the recipe. */
  ingredientNameFa: string;
  /** Grams of this ingredient for the WHOLE recipe (not per serving). */
  amountGrams: number;
  /** Optional note, e.g. «دانه‌شده» or «پخته». */
  notes?: string | null;
}

/** A substitute for one ingredient (spec 6.1 "جایگزین مواد"). */
export interface RecipeSubstitute {
  /** The ingredient being replaced. */
  ingredientNameFa: string;
  /** Reference food to use instead, when one exists. */
  foodItemId?: string | null;
  /** Persian display name of the substitute. */
  nameFa: string;
  /** Grams of the substitute for the whole recipe. */
  amountGrams?: number | null;
  noteFa?: string | null;
}

export interface RecipeStep {
  stepOrder: number;
  titleFa?: string | null;
  bodyFa: string;
  durationMinutes?: number | null;
}

/** Everything needed to compute a recipe's nutrition. */
export interface RecipeNutritionInput {
  servings: number;
  ingredients: RecipeIngredient[];
  /** per-100 g nutrients of each ingredient, keyed by reference food id. */
  per100gByFoodId: Record<string, NutrientSet>;
}

/* ------------------------------------------------------------- validation */

/**
 * Validate the vocabulary of a recipe. Returns a list of problems; an empty
 * list means the recipe is well-formed.
 */
export function validateRecipeMeta(input: {
  servings: number;
  difficulty?: string | null;
  dietTags?: readonly string[];
  allergens?: readonly string[];
  prepMinutes?: number | null;
  cookMinutes?: number | null;
}): string[] {
  const issues: string[] = [];
  if (!Number.isInteger(input.servings) || input.servings <= 0) {
    issues.push(`servings must be a positive integer, got ${input.servings}`);
  }
  if (input.difficulty && !RECIPE_DIFFICULTIES.includes(input.difficulty as RecipeDifficulty)) {
    issues.push(`unknown difficulty: ${input.difficulty}`);
  }
  for (const tag of input.dietTags ?? []) {
    if (!RECIPE_DIET_TAGS.includes(tag as RecipeDietTag)) issues.push(`unknown diet tag: ${tag}`);
  }
  for (const a of input.allergens ?? []) {
    if (!RECIPE_ALLERGENS.includes(a as RecipeAllergen)) issues.push(`unknown allergen: ${a}`);
  }
  for (const [name, value] of [["prepMinutes", input.prepMinutes], ["cookMinutes", input.cookMinutes]] as const) {
    if (value != null && (!Number.isFinite(value) || value < 0 || value > 600)) {
      issues.push(`${name} must be between 0 and 600 minutes, got ${value}`);
    }
  }
  return issues;
}

/**
 * Validate the ingredient list of a recipe: every ingredient must point at a
 * reference food and carry a positive gram amount.
 */
export function validateRecipeIngredients(
  ingredients: RecipeIngredient[],
  knownFoodIds: ReadonlySet<string>,
): string[] {
  const issues: string[] = [];
  if (ingredients.length === 0) issues.push("recipe must have at least one ingredient");
  ingredients.forEach((ing, i) => {
    if (!ing.foodItemId) issues.push(`ingredient[${i}]: foodItemId is required`);
    else if (!knownFoodIds.has(ing.foodItemId)) {
      issues.push(`ingredient[${i}]: unknown reference food ${ing.foodItemId}`);
    }
    if (!Number.isFinite(ing.amountGrams) || ing.amountGrams <= 0) {
      issues.push(`ingredient[${i}]: amountGrams must be positive, got ${ing.amountGrams}`);
    }
    if (!ing.ingredientNameFa?.trim()) issues.push(`ingredient[${i}]: ingredientNameFa is required`);
  });
  return issues;
}

/* -------------------------------------------------------------- nutrition */

/**
 * Compute the nutrition of a recipe from its ingredients.
 *
 * The engine does the math; this function only supplies it. Every ingredient
 * must be present in `per100gByFoodId` — a missing reference food is an error,
 * never a silently-dropped ingredient.
 */
export function computeRecipeNutrition(input: RecipeNutritionInput): {
  total: NutrientSet;
  perServing: NutrientSet;
  servings: number;
} {
  const missing = input.ingredients
    .map((i) => i.foodItemId)
    .filter((id) => !input.per100gByFoodId[id]);
  if (missing.length > 0) {
    throw new RangeError(`missing reference nutrients for: ${[...new Set(missing)].join(", ")}`);
  }
  const engineInputs: RecipeIngredientInput[] = input.ingredients.map((ing) => ({
    per100g: input.per100gByFoodId[ing.foodItemId],
    grams: ing.amountGrams,
  }));
  const result = calculateRecipeNutrition(engineInputs, input.servings);
  return {
    total: {
      kcal: result.kcal,
      proteinG: result.proteinG,
      carbsG: result.carbsG,
      fatG: result.fatG,
      fiberG: result.fiberG,
    },
    perServing: result.perServing,
    servings: result.servings,
  };
}

/**
 * Total wall-clock minutes a recipe needs (prep + cook). `null` when the
 * recipe declares neither, so the UI can honestly say "زمان نامشخص".
 */
export function totalMinutes(recipe: { prepMinutes?: number | null; cookMinutes?: number | null }): number | null {
  const parts = [recipe.prepMinutes, recipe.cookMinutes].filter(
    (v): v is number => v != null && Number.isFinite(v),
  );
  if (parts.length === 0) return null;
  return parts.reduce((a, b) => a + b, 0);
}

/* ---------------------------------------------------------------- filters */

export interface RecipeFilterInput {
  dietTag?: string | null;
  maxMinutes?: number | null;
  difficulty?: string | null;
  maxKcalPerServing?: number | null;
  /** Reference food ids the user says they have at home (spec 6.2 fridge). */
  availableFoodIds?: readonly string[] | null;
  /** Only ingredients from this set may be missing. */
  maxMissingIngredients?: number | null;
}

export interface RecipeFilterable {
  id: string;
  prepMinutes?: number | null;
  cookMinutes?: number | null;
  difficulty?: string | null;
  dietTags?: readonly string[];
  servings: number;
  ingredients: RecipeIngredient[];
  /** Nutrition per serving, already computed. */
  perServing: NutrientSet;
}

/**
 * Apply the library filters. `maxMissingIngredients` defaults to 0, i.e. a
 * recipe only matches an "I have these ingredients" search when the user has
 * EVERY ingredient.
 */
export function filterRecipes<T extends RecipeFilterable>(
  recipes: readonly T[],
  filter: RecipeFilterInput,
): T[] {
  const available = filter.availableFoodIds ? new Set(filter.availableFoodIds) : null;
  const maxMissing = filter.maxMissingIngredients ?? (available ? 0 : null);

  return recipes.filter((recipe) => {
    if (filter.dietTag && !(recipe.dietTags ?? []).includes(filter.dietTag)) return false;

    if (filter.difficulty && recipe.difficulty !== filter.difficulty) return false;

    if (filter.maxMinutes != null) {
      const minutes = totalMinutes(recipe);
      if (minutes != null && minutes > filter.maxMinutes) return false;
    }

    if (filter.maxKcalPerServing != null && recipe.perServing.kcal > filter.maxKcalPerServing) {
      return false;
    }

    if (available && maxMissing != null) {
      const missing = recipe.ingredients.filter((i) => !available.has(i.foodItemId)).length;
      if (missing > maxMissing) return false;
    }

    return true;
  });
}

/**
 * The ingredients a user is missing for a recipe, given what they have.
 * Used by the fridge feature (spec 6.2) and by the shopping list (P2-T04).
 */
export function missingIngredients<T extends RecipeFilterable>(
  recipe: T,
  availableFoodIds: readonly string[],
): RecipeIngredient[] {
  const available = new Set(availableFoodIds);
  return recipe.ingredients.filter((i) => !available.has(i.foodItemId));
}

/**
 * Allergens a recipe actually conflicts with, given the user's allergens.
 * The recipe's declared allergens are the source of truth; this only intersects
 * them with the user's list.
 */
export function allergenConflicts(
  recipeAllergens: readonly string[],
  userAllergens: readonly string[],
): RecipeAllergen[] {
  return sharedAllergenConflicts(recipeAllergens, userAllergens);
}

/**
 * Can the recipe be adapted for a user's allergens by substituting ingredients?
 * A recipe is adaptable when every conflicting allergen can be swapped out.
 * This is a *possibility* check, never a promise that the substitute is safe.
 */
export function isAdaptableForAllergens(
  recipeAllergens: readonly string[],
  userAllergens: readonly string[],
  substitutes: readonly RecipeSubstitute[],
): boolean {
  const conflicts = new Set(allergenConflicts(recipeAllergens, userAllergens));
  if (conflicts.size === 0) return true;
  // A substitute that carries a DIFFERENT reference food means the offending
  // ingredient can be replaced. We cannot map allergens to foods here, so we
  // require at least one substitute per conflicting allergen group.
  const replacedIngredients = new Set(substitutes.map((s) => s.ingredientNameFa));
  if (replacedIngredients.size === 0) return false;
  // Every conflicting allergen needs at least one substitution that is not
  // itself flagged with the same allergen. Conservatively: a recipe is only
  // adaptable when it declares substitutes AND the number of substitutes
  // covers the number of conflicts.
  return substitutes.length >= conflicts.size;
}
