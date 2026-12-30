/**
 * P2-T01 — reusable recipe seeding.
 *
 * Extracted from seed.ts so integration tests can seed the same recipes into
 * a throwaway database. Idempotent: stable ids + upserts.
 *
 * NOTE: no nutrition is written to the database. The kcal/macros of a recipe
 * are ALWAYS recomputed from `food_nutrients` when the recipe is read
 * (spec 5.7) — storing them here would let a reference-food correction
 * silently leave stale numbers behind.
 */
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { eq } from "drizzle-orm";
import * as schema from "./schema";
import { RECIPE_SEED } from "./recipe-seed-data";
import { validateRecipeSeed } from "./recipe-seed";
import type { SeedRecipe } from "./recipe-seed.types";

export async function seedRecipes(db: BetterSQLite3Database<typeof schema>) {
  const issues = validateRecipeSeed(RECIPE_SEED);
  if (issues.length > 0) {
    throw new Error(`recipe seed validation failed:\n- ${issues.join("\n- ")}`);
  }

  let ingredientCount = 0;
  let substituteCount = 0;
  let stepCount = 0;

  for (const recipe of RECIPE_SEED) {
    await db
      .insert(schema.recipes)
      .values(recipeValues(recipe))
      .onConflictDoUpdate({
        target: schema.recipes.id,
        set: { ...recipeValues(recipe), id: undefined },
      });

    // Ingredients and steps are replaced wholesale: the seed is the source of
    // truth for the editorial content, and stale rows would corrupt the
    // nutrition sum.
    await db.delete(schema.recipeIngredients).where(eq(schema.recipeIngredients.recipeId, recipe.id));
    await db.delete(schema.recipeSteps).where(eq(schema.recipeSteps.recipeId, recipe.id));
    await db.delete(schema.recipeSubstitutes).where(eq(schema.recipeSubstitutes.recipeId, recipe.id));

    for (const [index, ing] of recipe.ingredients.entries()) {
      ingredientCount += 1;
      await db.insert(schema.recipeIngredients).values({
        id: `${recipe.id}__ing_${index}`,
        recipeId: recipe.id,
        foodItemId: ing.foodItemId,
        ingredientNameFa: ing.nameFa,
        amountGrams: ing.amountGrams,
        quantity: null,
        unit: "g",
        notes: ing.notes ?? null,
        sortOrder: index,
      });
    }

    for (const [index, sub] of (recipe.substitutes ?? []).entries()) {
      substituteCount += 1;
      await db.insert(schema.recipeSubstitutes).values({
        id: `${recipe.id}__sub_${index}`,
        recipeId: recipe.id,
        ingredientNameFa: sub.ingredientNameFa,
        foodItemId: sub.foodItemId ?? null,
        nameFa: sub.nameFa,
        amountGrams: sub.amountGrams ?? null,
        noteFa: sub.noteFa ?? null,
        sortOrder: index,
      });
    }

    for (const [index, step] of recipe.steps.entries()) {
      stepCount += 1;
      await db.insert(schema.recipeSteps).values({
        id: `${recipe.id}__step_${index}`,
        recipeId: recipe.id,
        stepOrder: index + 1,
        titleFa: step.titleFa ?? null,
        bodyFa: step.bodyFa,
        imageUrl: null,
        durationMinutes: step.durationMinutes ?? null,
      });
    }
  }

  return { ingredientCount, substituteCount, stepCount };
}

function recipeValues(recipe: SeedRecipe) {
  return {
    id: recipe.id,
    titleFa: recipe.titleFa,
    titleEn: recipe.titleEn,
    descriptionFa: recipe.descriptionFa,
    imageUrl: recipe.imagePath ?? null,
    prepMinutes: recipe.prepMinutes,
    cookMinutes: recipe.cookMinutes,
    difficulty: recipe.difficulty,
    servings: recipe.servings,
    dietTagsJson: JSON.stringify(recipe.dietTags),
    allergensJson: JSON.stringify(recipe.allergens),
    costEstimateToman: recipe.costEstimateToman ?? null,
    status: "published",
    sourceKind: "editorial",
    createdByUserId: null,
    verifiedBy: "editorial-team",
  };
}
