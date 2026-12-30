/**
 * P2-T01 — recipe service integration tests (real SQLite database).
 *
 * These tests prove the promise of the task: a recipe's kcal is the sum of
 * its ingredients, computed from the reference food database, and it changes
 * when the reference data changes.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { and, eq, inArray } from "drizzle-orm";
import * as schema from "@/data/schema";

const dbPath = path.join(os.tmpdir(), `health-p2t01-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

type RecipeModule = typeof import("./recipe-service");
let recipeService: RecipeModule;
let sqlite: Database.Database;
let db: ReturnType<typeof drizzle<typeof schema>>;

beforeAll(async () => {
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  migrate(drizzle(sqlite, { schema }), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  db = drizzle(sqlite, { schema });

  const { SOURCES } = await import("@/data/seed-data");
  for (const s of SOURCES) await db.insert(schema.foodSources).values(s).onConflictDoNothing();
  const { seedFoods } = await import("@/data/food-seed-runner");
  await seedFoods(db);
  const { seedRecipes } = await import("@/data/recipe-seed-runner");
  await seedRecipes(db);

  recipeService = await import("./recipe-service");
});

afterAll(() => {
  sqlite.close();
  for (const suffix of ["", "-wal", "-shm"]) {
    try {
      fs.rmSync(dbPath + suffix);
    } catch {
      /* ignore */
    }
  }
});

describe("P2-T01 recipes — seeded content", () => {
  it("seeds at least 30 published recipes", async () => {
    const rows = await db.select().from(schema.recipes);
    expect(rows.length).toBeGreaterThanOrEqual(30);
    expect(rows.every((r) => r.status === "published")).toBe(true);
  });

  it("every recipe has ingredients, steps and substitutes", async () => {
    const recipes = await db.select().from(schema.recipes);
    for (const recipe of recipes) {
      const ingredients = await db
        .select()
        .from(schema.recipeIngredients)
        .where(eq(schema.recipeIngredients.recipeId, recipe.id));
      const steps = await db
        .select()
        .from(schema.recipeSteps)
        .where(eq(schema.recipeSteps.recipeId, recipe.id));
      const substitutes = await db
        .select()
        .from(schema.recipeSubstitutes)
        .where(eq(schema.recipeSubstitutes.recipeId, recipe.id));
      expect(ingredients.length, recipe.id).toBeGreaterThan(0);
      expect(steps.length, recipe.id).toBeGreaterThanOrEqual(2);
      expect(substitutes.length, recipe.id).toBeGreaterThan(0);
    }
  });

  it("every ingredient points at a real reference food", async () => {
    const ingredients = await db.select().from(schema.recipeIngredients);
    const foods = await db.select({ id: schema.foodItems.id }).from(schema.foodItems);
    const known = new Set(foods.map((f) => f.id));
    for (const ing of ingredients) {
      expect(ing.foodItemId, ing.id).not.toBeNull();
      expect(known.has(ing.foodItemId!), ing.id).toBe(true);
    }
  });

  it("re-seeding is idempotent", async () => {
    const { seedRecipes } = await import("@/data/recipe-seed-runner");
    const before = await db.select().from(schema.recipes);
    const beforeIngredients = await db.select().from(schema.recipeIngredients);
    await seedRecipes(db);
    const after = await db.select().from(schema.recipes);
    const afterIngredients = await db.select().from(schema.recipeIngredients);
    expect(after.length).toBe(before.length);
    expect(afterIngredients.length).toBe(beforeIngredients.length);
  });
});

describe("P2-T01 recipes — nutrition is computed from the reference database", () => {
  it("the library reports a per-serving kcal for every recipe", async () => {
    const recipes = await recipeService.listRecipes();
    expect(recipes.length).toBeGreaterThanOrEqual(30);
    for (const recipe of recipes) {
      expect(recipe.perServing.kcal, recipe.id).toBeGreaterThan(60);
      expect(recipe.perServing.kcal, recipe.id).toBeLessThan(1200);
      expect(recipe.perServing.proteinG, recipe.id).toBeGreaterThan(0);
      expect(recipe.servings, recipe.id).toBeGreaterThan(0);
    }
  });

  it("the per-serving kcal is the sum of the ingredients divided by the servings", async () => {
    const recipes = await recipeService.listRecipes();
    for (const recipe of recipes) {
      const detail = await recipeService.getRecipe(recipe.id);
      expect(detail, recipe.id).not.toBeNull();

      // Rebuild the total from the raw reference rows of each ingredient.
      const nutrientRows = await db
        .select()
        .from(schema.foodNutrients)
        .where(
          inArray(
            schema.foodNutrients.foodItemId,
            detail!.ingredients.map((i) => i.foodItemId),
          ),
        );
      const per100 = new Map<string, number>();
      for (const row of nutrientRows) {
        if (row.nutrientKey === "energy_kcal") per100.set(row.foodItemId, row.amountPer100g);
      }
      const handTotal = detail!.ingredients.reduce((sum, ing) => {
        const value = per100.get(ing.foodItemId) ?? 0;
        return sum + (value * ing.amountGrams) / 100;
      }, 0);

      expect(detail!.total.kcal, recipe.id).toBeCloseTo(handTotal, 6);
      expect(detail!.perServing.kcal, recipe.id).toBeCloseTo(handTotal / detail!.servings, 6);
    }
  });

  it("matches a hand calculation for عدسی", async () => {
    const detail = await recipeService.getRecipe("recipe_adasi");
    expect(detail).not.toBeNull();

    // Hand calculation from the raw reference rows:
    // 250 g lentils (352 kcal/100 g) + 120 g onion (40) + 15 g garlic (149)
    // + 40 g olive oil (884) + 400 g tomato (18), for 4 servings.
    const handTotal = 352 * 2.5 + 40 * 1.2 + 149 * 0.15 + 884 * 0.4 + 18 * 4;
    expect(detail!.total.kcal).toBeCloseTo(handTotal, 6);
    expect(detail!.perServing.kcal).toBeCloseTo(handTotal / 4, 6);
    expect(detail!.servings).toBe(4);
  });

  it("recomputes when the reference food changes, so history cannot go stale", async () => {
    // Take one recipe, note its kcal, then correct the reference food.
    const before = await recipeService.getRecipe("recipe_adasi");
    const oliveOil = await db
      .select()
      .from(schema.foodNutrients)
      .where(
        and(
          eq(schema.foodNutrients.foodItemId, "food_olive_oil"),
          eq(schema.foodNutrients.nutrientKey, "energy_kcal"),
        ),
      );
    const originalKcal = oliveOil[0].amountPer100g;

    await db
      .update(schema.foodNutrients)
      .set({ amountPer100g: originalKcal + 100 })
      .where(
        and(
          eq(schema.foodNutrients.foodItemId, "food_olive_oil"),
          eq(schema.foodNutrients.nutrientKey, "energy_kcal"),
        ),
      );

    const after = await recipeService.getRecipe("recipe_adasi");
    // 40 g of oil -> +0.4 * 100 kcal.
    expect(after!.total.kcal).toBeCloseTo(before!.total.kcal + 40, 6);
    expect(after!.perServing.kcal).toBeCloseTo(before!.perServing.kcal + 10, 6);

    // restore
    await db
      .update(schema.foodNutrients)
      .set({ amountPer100g: originalKcal })
      .where(
        and(
          eq(schema.foodNutrients.foodItemId, "food_olive_oil"),
          eq(schema.foodNutrients.nutrientKey, "energy_kcal"),
        ),
      );
  });
});

describe("P2-T01 recipes — the library filters", () => {
  it("filters by diet tag", async () => {
    const vegan = await recipeService.listRecipes({ dietTag: "vegan" });
    expect(vegan.length).toBeGreaterThan(0);
    for (const recipe of vegan) expect(recipe.dietTags).toContain("vegan");
  });

  it("filters by total minutes", async () => {
    const quick = await recipeService.listRecipes({ maxMinutes: 30 });
    for (const recipe of quick) {
      expect(recipe.totalMinutes).not.toBeNull();
      expect(recipe.totalMinutes!).toBeLessThanOrEqual(30);
    }
  });

  it("filters by max kcal per serving", async () => {
    const light = await recipeService.listRecipes({ maxKcalPerServing: 250 });
    for (const recipe of light) expect(recipe.perServing.kcal).toBeLessThanOrEqual(250);
  });

  it("filters by difficulty", async () => {
    const easy = await recipeService.listRecipes({ difficulty: "easy" });
    expect(easy.length).toBeGreaterThan(0);
    for (const recipe of easy) expect(recipe.difficulty).toBe("easy");
  });

  it("filters by the ingredients the user has at home", async () => {
    const recipes = await recipeService.listRecipes();
    const target = recipes.find((r) => r.id === "recipe_adasi")!;
    const detail = await recipeService.getRecipe(target.id);
    const allFoodIds = detail!.ingredients.map((i) => i.foodItemId);

    // Everything on hand -> the recipe matches.
    const withAll = await recipeService.listRecipes({ availableFoodIds: allFoodIds });
    expect(withAll.map((r) => r.id)).toContain(target.id);

    // Nothing on hand -> the recipe does not match.
    const withNone = await recipeService.listRecipes({ availableFoodIds: [] });
    expect(withNone.map((r) => r.id)).not.toContain(target.id);

    // All but one -> it matches only when one ingredient may be missing.
    const allButOne = allFoodIds.slice(1);
    expect(
      (await recipeService.listRecipes({ availableFoodIds: allButOne })).map((r) => r.id),
    ).not.toContain(target.id);
    expect(
      (
        await recipeService.listRecipes({
          availableFoodIds: allButOne,
          maxMissingIngredients: 1,
        })
      ).map((r) => r.id),
    ).toContain(target.id);
  });

  it("reports which ingredients are missing", async () => {
    const detail = await recipeService.getRecipe("recipe_adasi");
    const result = recipeService.availability(detail!, []);
    expect(result.totalCount).toBe(detail!.ingredients.length);
    expect(result.missingCount).toBe(detail!.ingredients.length);
    expect(result.haveCount).toBe(0);

    const allFoodIds = detail!.ingredients.map((i) => i.foodItemId);
    const full = recipeService.availability(detail!, allFoodIds);
    expect(full.missingCount).toBe(0);
    expect(full.missing).toEqual([]);
  });
});

describe("P2-T01 recipes — the recipe card", () => {
  it("returns the ingredients with their reference food names", async () => {
    const detail = await recipeService.getRecipe("recipe_adasi");
    expect(detail).not.toBeNull();
    expect(detail!.ingredients.length).toBe(5);
    const lentil = detail!.ingredients.find((i) => i.foodItemId === "food_lentils_raw");
    expect(lentil).toBeDefined();
    expect(lentil!.foodNameFa).toBe("عدس خام"); // the reference food name
    expect(lentil!.ingredientNameFa).toBe("عدس"); // the name used in the recipe
    expect(lentil!.amountGrams).toBe(250);
    expect(lentil!.foodVerificationStatus).toBeTruthy();
  });

  it("returns the steps in order", async () => {
    const detail = await recipeService.getRecipe("recipe_adasi");
    expect(detail!.steps.length).toBeGreaterThanOrEqual(2);
    expect(detail!.steps[0].stepOrder).toBe(1);
    expect(detail!.steps.map((s) => s.stepOrder)).toEqual(
      detail!.steps.map((_, i) => i + 1),
    );
  });

  it("returns the substitutes with their reference food where one exists", async () => {
    const detail = await recipeService.getRecipe("recipe_adasi");
    expect(detail!.substitutes.length).toBeGreaterThan(0);
    for (const sub of detail!.substitutes) {
      expect(sub.nameFa).toBeTruthy();
      expect(sub.ingredientNameFa).toBeTruthy();
    }
    const withFood = detail!.substitutes.find((s) => s.foodItemId);
    expect(withFood).toBeDefined();
    expect(withFood!.foodItemId).toMatch(/^food_/);
  });

  it("returns null for an unknown recipe id", async () => {
    expect(await recipeService.getRecipe("recipe_does_not_exist")).toBeNull();
  });

  it("declares diet tags and allergens in Persian vocabulary", async () => {
    const detail = await recipeService.getRecipe("recipe_adasi");
    expect(detail!.dietTags.length).toBeGreaterThan(0);
    expect(detail!.allergens).toEqual([]);
    const eggRecipe = await recipeService.getRecipe("recipe_kookoo_sabzi");
    expect(eggRecipe!.allergens).toContain("egg");
  });
});
