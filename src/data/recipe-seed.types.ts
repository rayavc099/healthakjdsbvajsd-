/**
 * P2-T01 — recipe seed types.
 *
 * Every ingredient points at a reference food (`food_*`) and carries a gram
 * amount for the WHOLE recipe. The nutrition of a recipe is never stored:
 * it is always recomputed from the reference database (spec 5.7 / 16.1).
 */
import type { RecipeAllergen, RecipeDietTag, RecipeDifficulty } from "../lib/recipe";

export interface SeedRecipeIngredient {
  /** Reference food id — must exist in the food seed. */
  foodItemId: string;
  /** Persian name of the ingredient as it appears in the recipe. */
  nameFa: string;
  /** Grams for the whole recipe (all servings). */
  amountGrams: number;
  notes?: string;
}

export interface SeedRecipeSubstitute {
  /** The ingredient being replaced. */
  ingredientNameFa: string;
  /** Reference food to use instead (nullable for a free-text suggestion). */
  foodItemId?: string | null;
  nameFa: string;
  amountGrams?: number | null;
  noteFa?: string;
}

export interface SeedRecipeStep {
  titleFa?: string;
  bodyFa: string;
  durationMinutes?: number;
}

export interface SeedRecipeInput {
  /** Stable slug; the DB id becomes `recipe_<slug>`. */
  slug: string;
  titleFa: string;
  titleEn: string;
  descriptionFa: string;
  /**
   * Photo in `public/recipes/`. Either project-generated artwork or a freely
   * licensed Wikimedia Commons photograph — the licence of every third-party
   * photo is recorded in `src/data/recipe-image-credits.ts`.
   */
  imagePath?: string | null;
  prepMinutes: number;
  cookMinutes: number;
  difficulty: RecipeDifficulty;
  servings: number;
  dietTags: RecipeDietTag[];
  allergens: RecipeAllergen[];
  /** Only set when we have trustworthy cost data (spec 6.1). */
  costEstimateToman?: number | null;
  ingredients: SeedRecipeIngredient[];
  substitutes?: SeedRecipeSubstitute[];
  steps: SeedRecipeStep[];
}

export interface SeedRecipe extends SeedRecipeInput {
  id: string;
}

/** Stable id so re-seeding is idempotent: `recipe_<slug>`. */
export function defineRecipe(input: SeedRecipeInput): SeedRecipe {
  return { ...input, id: `recipe_${input.slug}` };
}
