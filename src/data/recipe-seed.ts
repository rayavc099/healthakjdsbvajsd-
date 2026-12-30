/**
 * P2-T01 — recipe seed validation.
 *
 * Runs before any insert and in the unit tests. The rules protect the two
 * promises that matter:
 *
 *   1. every ingredient points at a REAL reference food, so the nutrition of
 *      a recipe is always computable from the database (spec 5.7);
 *   2. every recipe declares enough for the UI to be honest — servings,
 *      difficulty, steps, and no duplicate ids.
 */
import { RECIPE_ALLERGENS, RECIPE_DIET_TAGS, RECIPE_DIFFICULTIES } from "../lib/recipe";
import { ALL_FOODS } from "./food-seed";
import type { SeedRecipe } from "./recipe-seed.types";

const KNOWN_FOOD_IDS = new Set(ALL_FOODS.map((f) => f.id));

export function validateRecipeSeed(recipes: SeedRecipe[]): string[] {
  const issues: string[] = [];
  const ids = new Set<string>();
  const titles = new Set<string>();

  if (recipes.length < 30) {
    issues.push(`the seed must contain at least 30 recipes, got ${recipes.length}`);
  }

  for (const recipe of recipes) {
    const at = `${recipe.id} (${recipe.titleFa})`;
    if (ids.has(recipe.id)) issues.push(`${at}: duplicate id`);
    ids.add(recipe.id);
    if (titles.has(recipe.titleFa)) issues.push(`${at}: duplicate titleFa`);
    titles.add(recipe.titleFa);

    if (!recipe.titleFa?.trim()) issues.push(`${at}: empty titleFa`);
    if (!recipe.titleEn?.trim()) issues.push(`${at}: empty titleEn`);
    if (!recipe.descriptionFa?.trim()) issues.push(`${at}: empty descriptionFa`);
    if (recipe.imagePath && !recipe.imagePath.startsWith("/recipes/")) {
      issues.push(`${at}: imagePath must be a project image under /recipes/`);
    }

    if (!RECIPE_DIFFICULTIES.includes(recipe.difficulty)) {
      issues.push(`${at}: bad difficulty ${recipe.difficulty}`);
    }
    if (!Number.isInteger(recipe.servings) || recipe.servings <= 0) {
      issues.push(`${at}: servings must be a positive integer, got ${recipe.servings}`);
    }
    for (const [name, value] of [
      ["prepMinutes", recipe.prepMinutes],
      ["cookMinutes", recipe.cookMinutes],
    ] as const) {
      if (!Number.isFinite(value) || value < 0 || value > 600) {
        issues.push(`${at}: ${name} must be between 0 and 600, got ${value}`);
      }
    }
    if (recipe.costEstimateToman != null && recipe.costEstimateToman < 0) {
      issues.push(`${at}: costEstimateToman must be positive when present`);
    }

    for (const tag of recipe.dietTags) {
      if (!RECIPE_DIET_TAGS.includes(tag)) issues.push(`${at}: bad diet tag ${tag}`);
    }
    for (const allergen of recipe.allergens) {
      if (!RECIPE_ALLERGENS.includes(allergen)) issues.push(`${at}: bad allergen ${allergen}`);
    }

    // --- ingredients
    if (recipe.ingredients.length === 0) issues.push(`${at}: no ingredients`);
    for (const [i, ing] of recipe.ingredients.entries()) {
      if (!KNOWN_FOOD_IDS.has(ing.foodItemId)) {
        issues.push(`${at}: ingredient[${i}] references unknown food ${ing.foodItemId}`);
      }
      if (!ing.nameFa?.trim()) issues.push(`${at}: ingredient[${i}] has no nameFa`);
      if (!Number.isFinite(ing.amountGrams) || ing.amountGrams <= 0) {
        issues.push(`${at}: ingredient[${i}] amountGrams must be positive, got ${ing.amountGrams}`);
      }
    }
    const seenFoods = new Set<string>();
    for (const [i, ing] of recipe.ingredients.entries()) {
      if (seenFoods.has(ing.foodItemId)) {
        issues.push(`${at}: ingredient[${i}] repeats food ${ing.foodItemId}`);
      }
      seenFoods.add(ing.foodItemId);
    }

    // --- substitutes
    const ingredientNames = new Set(recipe.ingredients.map((i) => i.nameFa));
    for (const [i, sub] of (recipe.substitutes ?? []).entries()) {
      if (!sub.nameFa?.trim()) issues.push(`${at}: substitute[${i}] has no nameFa`);
      if (sub.foodItemId && !KNOWN_FOOD_IDS.has(sub.foodItemId)) {
        issues.push(`${at}: substitute[${i}] references unknown food ${sub.foodItemId}`);
      }
      if (sub.amountGrams != null && (!Number.isFinite(sub.amountGrams) || sub.amountGrams <= 0)) {
        issues.push(`${at}: substitute[${i}] amountGrams must be positive when present`);
      }
      if (!ingredientNames.has(sub.ingredientNameFa)) {
        issues.push(
          `${at}: substitute[${i}] replaces "${sub.ingredientNameFa}" which is not an ingredient`,
        );
      }
    }

    // --- steps
    if (recipe.steps.length === 0) issues.push(`${at}: no steps`);
    for (const [i, step] of recipe.steps.entries()) {
      if (!step.bodyFa?.trim()) issues.push(`${at}: step[${i}] has no bodyFa`);
      if (step.durationMinutes != null && step.durationMinutes < 0) {
        issues.push(`${at}: step[${i}] durationMinutes must be positive`);
      }
    }
  }

  return issues;
}

export interface RecipeSeedStats {
  total: number;
  iranian: number;
  vegetarian: number;
  vegan: number;
  highProtein: number;
  ingredients: number;
  substitutes: number;
  steps: number;
}

export function recipeSeedStats(recipes: SeedRecipe[] = []): RecipeSeedStats {
  const list = recipes.length > 0 ? recipes : [];
  return {
    total: list.length,
    iranian: list.filter((r) => r.dietTags.includes("iranian")).length,
    vegetarian: list.filter((r) => r.dietTags.includes("vegetarian")).length,
    vegan: list.filter((r) => r.dietTags.includes("vegan")).length,
    highProtein: list.filter((r) => r.dietTags.includes("high_protein")).length,
    ingredients: list.reduce((n, r) => n + r.ingredients.length, 0),
    substitutes: list.reduce((n, r) => n + (r.substitutes?.length ?? 0), 0),
    steps: list.reduce((n, r) => n + r.steps.length, 0),
  };
}
