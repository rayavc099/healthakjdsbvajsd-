import type { NutrientSet } from "./types";
import { scaleNutrients } from "./units";
import { assertPositive } from "./bmi";

/**
 * Recipe nutrition (spec 5.7 / 16.1): total = sum of ingredients (each from the
 * reference food database), per-serving = total / servings.
 * AI may propose a recipe text; the final numbers ALWAYS come from here.
 */
export interface RecipeIngredientInput {
  /** Nutrients per 100 g of this ingredient from the reference database. */
  per100g: NutrientSet;
  grams: number;
}

export interface RecipeNutritionResult extends NutrientSet {
  /** Per-serving values */
  perServing: NutrientSet;
  servings: number;
}

export function calculateRecipeNutrition(
  ingredients: RecipeIngredientInput[],
  servings: number,
): RecipeNutritionResult {
  if (!Array.isArray(ingredients) || ingredients.length === 0) {
    throw new RangeError("recipe must have at least one ingredient");
  }
  if (!Number.isInteger(servings) || servings <= 0) {
    throw new RangeError(`servings must be a positive integer, got ${servings}`);
  }
  const total: NutrientSet = { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 };
  for (const ing of ingredients) {
    assertPositive(ing.grams, "ingredient.grams");
    const scaled = scaleNutrients(ing.per100g, ing.grams);
    total.kcal += scaled.kcal;
    total.proteinG += scaled.proteinG;
    total.carbsG += scaled.carbsG;
    total.fatG += scaled.fatG;
    total.fiberG += scaled.fiberG;
  }
  return {
    ...total,
    servings,
    perServing: {
      kcal: total.kcal / servings,
      proteinG: total.proteinG / servings,
      carbsG: total.carbsG / servings,
      fatG: total.fatG / servings,
      fiberG: total.fiberG / servings,
    },
  };
}
