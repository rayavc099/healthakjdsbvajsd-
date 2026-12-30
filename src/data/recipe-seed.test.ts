/**
 * P2-T01 — recipe seed tests.
 *
 * The seed is reference content, so it gets the same treatment as the food
 * seed: validated before it is ever inserted, and validated here.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { RECIPE_SEED } from "./recipe-seed-data";
import { recipeSeedStats, validateRecipeSeed } from "./recipe-seed";
import { computeRecipeNutrition, HIGH_PROTEIN_GRAMS_PER_SERVING, LOW_CARB_GRAMS_PER_SERVING } from "@/lib/recipe";
import { ALL_FOODS } from "./food-seed";
import {
  RECIPE_IMAGE_CREDITS,
  getRecipeImageCredit,
  recipeImageFileName,
} from "./recipe-image-credits";

const NUTRIENTS_BY_FOOD = new Map(
  ALL_FOODS.map((f) => [
    f.id,
    {
      kcal: f.nutrients.kcal,
      proteinG: f.nutrients.proteinG,
      carbsG: f.nutrients.carbsG,
      fatG: f.nutrients.fatG,
      fiberG: f.nutrients.fiberG,
    },
  ]),
);

describe("recipe seed validation", () => {
  it("has no issues", () => {
    expect(validateRecipeSeed(RECIPE_SEED)).toEqual([]);
  });

  it("seeds at least 30 recipes", () => {
    expect(RECIPE_SEED.length).toBeGreaterThanOrEqual(30);
  });

  it("gives every recipe a unique id and title", () => {
    expect(new Set(RECIPE_SEED.map((r) => r.id)).size).toBe(RECIPE_SEED.length);
    expect(new Set(RECIPE_SEED.map((r) => r.titleFa)).size).toBe(RECIPE_SEED.length);
  });

  it("covers both Iranian and healthy recipes", () => {
    const stats = recipeSeedStats(RECIPE_SEED);
    expect(stats.iranian).toBeGreaterThanOrEqual(20);
    expect(stats.vegetarian).toBeGreaterThanOrEqual(15);
    expect(stats.highProtein).toBeGreaterThanOrEqual(10);
  });

  it("gives every recipe at least one ingredient and two steps", () => {
    for (const recipe of RECIPE_SEED) {
      expect(recipe.ingredients.length, recipe.id).toBeGreaterThan(0);
      expect(recipe.steps.length, recipe.id).toBeGreaterThanOrEqual(2);
    }
  });

  it("gives every recipe a substitute for at least one ingredient", () => {
    for (const recipe of RECIPE_SEED) {
      expect((recipe.substitutes?.length ?? 0), recipe.id).toBeGreaterThan(0);
    }
  });

  it("only references real reference foods", () => {
    const known = new Set(ALL_FOODS.map((f) => f.id));
    for (const recipe of RECIPE_SEED) {
      for (const ing of recipe.ingredients) {
        expect(known.has(ing.foodItemId), `${recipe.id} -> ${ing.foodItemId}`).toBe(true);
      }
      for (const sub of recipe.substitutes ?? []) {
        if (sub.foodItemId) {
          expect(known.has(sub.foodItemId), `${recipe.id} -> ${sub.foodItemId}`).toBe(true);
        }
      }
    }
  });

  it("declares the allergens that its ingredients imply", () => {
    // A recipe with bread, pasta or flour carries gluten; one with yoghurt,
    // cheese or butter carries dairy; one with eggs carries egg.
    for (const recipe of RECIPE_SEED) {
      const foodIds = recipe.ingredients.map((i) => i.foodItemId);
      const hasGluten = foodIds.some((id) =>
        ["food_nan_lavash", "food_nan_sangak", "food_nan_taftoon", "food_nan_barbari", "food_pasta_cooked", "food_pasta_raw", "food_whole_wheat_flour"].includes(id),
      );
      const hasDairy = foodIds.some((id) =>
        ["food_mast_chekideh", "food_yogurt_greek_lowfat", "food_panir_sefid_mahali", "food_feta_cheese", "food_cheddar", "food_mozzarella", "food_butter_salted", "food_milk_whole", "food_milk_lowfat_1pct", "food_kashk_maye"].includes(id),
      );
      const hasEgg = foodIds.some((id) => ["food_egg_raw", "food_egg_boiled", "food_egg_yolk_raw", "food_egg_white_raw"].includes(id));

      if (hasGluten) expect(recipe.allergens, recipe.id).toContain("gluten");
      if (hasDairy) expect(recipe.allergens, recipe.id).toContain("dairy");
      if (hasEgg) expect(recipe.allergens, recipe.id).toContain("egg");
    }
  });

  it("never claims a diet tag that contradicts its ingredients", () => {
    // Meat, fish and shellfish break BOTH vegetarian and vegan.
    const MEAT_FISH = [
      "food_chicken_breast_raw", "food_chicken_breast_grilled", "food_chicken_thigh_raw",
      "food_chicken_thigh_cooked", "food_ground_beef_90_raw", "food_ground_beef_90_cooked",
      "food_lamb_shoulder_cooked", "food_salmon_cooked", "food_trout_cooked",
      "food_tuna_in_water_canned", "food_shrimp_cooked",
    ];
    // Eggs and dairy break vegan but are still vegetarian.
    const EGG_DAIRY = [
      "food_egg_raw", "food_egg_boiled", "food_egg_yolk_raw", "food_egg_white_raw",
      "food_mast_chekideh", "food_yogurt_greek_lowfat", "food_panir_sefid_mahali",
      "food_feta_cheese", "food_cheddar", "food_mozzarella", "food_butter_salted",
      "food_milk_whole", "food_milk_lowfat_1pct", "food_kashk_maye", "food_honey_natural",
    ];

    for (const recipe of RECIPE_SEED) {
      const foodIds = recipe.ingredients.map((i) => i.foodItemId);
      const hasMeat = foodIds.some((id) => MEAT_FISH.includes(id));
      const hasEggDairy = foodIds.some((id) => EGG_DAIRY.includes(id));

      if (hasMeat) {
        expect(recipe.dietTags, recipe.id).not.toContain("vegan");
        expect(recipe.dietTags, recipe.id).not.toContain("vegetarian");
      } else if (hasEggDairy) {
        expect(recipe.dietTags, recipe.id).not.toContain("vegan");
      } else {
        // No animal product at all: it may be called vegetarian.
        expect(recipe.dietTags, recipe.id).toContain("vegetarian");
      }
    }
  });

  it("never claims gluten_free, nut_free or dairy_free when the ingredient says otherwise", () => {
    const GLUTEN = [
      "food_nan_lavash", "food_nan_sangak", "food_nan_taftoon", "food_nan_barbari",
      "food_pasta_cooked", "food_pasta_raw", "food_whole_wheat_flour",
      "food_oats_raw", "food_oats_cooked", "food_bulgur_cooked",
    ];
    const NUTS = [
      "food_almonds_raw", "food_walnuts_raw", "food_pistachios_raw", "food_cashews_raw",
      "food_hazelnuts_raw", "food_peanut_butter", "food_peanuts_raw",
    ];
    const DAIRY = [
      "food_mast_chekideh", "food_yogurt_greek_lowfat", "food_panir_sefid_mahali",
      "food_feta_cheese", "food_cheddar", "food_mozzarella", "food_butter_salted",
      "food_milk_whole", "food_milk_lowfat_1pct", "food_kashk_maye",
    ];

    for (const recipe of RECIPE_SEED) {
      const foodIds = recipe.ingredients.map((i) => i.foodItemId);
      if (recipe.dietTags.includes("gluten_free")) {
        expect(foodIds.some((id) => GLUTEN.includes(id)), recipe.id).toBe(false);
      }
      if (recipe.dietTags.includes("nut_free")) {
        expect(foodIds.some((id) => NUTS.includes(id)), recipe.id).toBe(false);
      }
      if (recipe.dietTags.includes("dairy_free")) {
        expect(foodIds.some((id) => DAIRY.includes(id)), recipe.id).toBe(false);
      }
    }
  });

  it("backs the high_protein and low_carb tags with the actual numbers", () => {
    for (const recipe of RECIPE_SEED) {
      const per100gByFoodId: Record<string, (typeof NUTRIENTS_BY_FOOD extends Map<string, infer V> ? V : never)> = {};
      for (const ing of recipe.ingredients) {
        per100gByFoodId[ing.foodItemId] = NUTRIENTS_BY_FOOD.get(ing.foodItemId)!;
      }
      const nutrition = computeRecipeNutrition({
        servings: recipe.servings,
        ingredients: recipe.ingredients.map((i) => ({
          foodItemId: i.foodItemId,
          ingredientNameFa: i.nameFa,
          amountGrams: i.amountGrams,
        })),
        per100gByFoodId,
      });

      if (recipe.dietTags.includes("high_protein")) {
        expect(nutrition.perServing.proteinG, recipe.id).toBeGreaterThanOrEqual(
          HIGH_PROTEIN_GRAMS_PER_SERVING,
        );
      }
      if (recipe.dietTags.includes("low_carb")) {
        expect(nutrition.perServing.carbsG, recipe.id).toBeLessThanOrEqual(
          LOW_CARB_GRAMS_PER_SERVING,
        );
      }
    }
  });
});

describe("recipe nutrition is computed from the reference database", () => {
  it("every seeded recipe has a positive, plausible kcal per serving", () => {
    for (const recipe of RECIPE_SEED) {
      const per100gByFoodId: Record<string, (typeof NUTRIENTS_BY_FOOD extends Map<string, infer V> ? V : never)> = {};
      for (const ing of recipe.ingredients) {
        const set = NUTRIENTS_BY_FOOD.get(ing.foodItemId);
        expect(set, `${recipe.id} -> ${ing.foodItemId}`).toBeDefined();
        per100gByFoodId[ing.foodItemId] = set!;
      }
      const nutrition = computeRecipeNutrition({
        servings: recipe.servings,
        ingredients: recipe.ingredients.map((i) => ({
          foodItemId: i.foodItemId,
          ingredientNameFa: i.nameFa,
          amountGrams: i.amountGrams,
        })),
        per100gByFoodId,
      });

      expect(nutrition.perServing.kcal, recipe.id).toBeGreaterThan(60);
      expect(nutrition.perServing.kcal, recipe.id).toBeLessThan(1200);
      expect(nutrition.perServing.proteinG, recipe.id).toBeGreaterThan(0);
      expect(nutrition.perServing.fiberG, recipe.id).toBeGreaterThan(0);
    }
  });

  it("matches a hand calculation for عدسی", () => {
    const recipe = RECIPE_SEED.find((r) => r.slug === "adasi")!;
    const per100gByFoodId: Record<string, (typeof NUTRIENTS_BY_FOOD extends Map<string, infer V> ? V : never)> = {};
    for (const ing of recipe.ingredients) {
      per100gByFoodId[ing.foodItemId] = NUTRIENTS_BY_FOOD.get(ing.foodItemId)!;
    }
    const nutrition = computeRecipeNutrition({
      servings: recipe.servings,
      ingredients: recipe.ingredients.map((i) => ({
        foodItemId: i.foodItemId,
        ingredientNameFa: i.nameFa,
        amountGrams: i.amountGrams,
      })),
      per100gByFoodId,
    });

    // Hand calculation straight from the reference rows:
    // 250 g lentils (352 kcal/100 g) + 120 g onion (40) + 15 g garlic (149)
    // + 40 g olive oil (884) + 400 g tomato (18).
    const total = 352 * 2.5 + 40 * 1.2 + 149 * 0.15 + 884 * 0.4 + 18 * 4;
    expect(nutrition.total.kcal).toBeCloseTo(total, 6);
    expect(nutrition.perServing.kcal).toBeCloseTo(total / 4, 6);
  });
});

describe("recipe images", () => {
  it("every referenced image exists in the project", () => {
    const publicDir = path.join(process.cwd(), "public");
    for (const recipe of RECIPE_SEED) {
      if (!recipe.imagePath) continue;
      const file = path.join(publicDir, recipe.imagePath.replace(/^\//, ""));
      expect(fs.existsSync(file), `${recipe.id} -> ${recipe.imagePath}`).toBe(true);
    }
  });

  it("at least 30 recipes have a project image", () => {
    const withImage = RECIPE_SEED.filter((r) => Boolean(r.imagePath));
    expect(withImage.length).toBeGreaterThanOrEqual(30);
  });

  it("every recipe image is covered by the attribution manifest", () => {
    for (const recipe of RECIPE_SEED) {
      if (!recipe.imagePath) continue;
      const file = recipeImageFileName(recipe.imagePath);
      expect(getRecipeImageCredit(file), `${recipe.id} -> ${file}`).toBeDefined();
    }
  });

  it("third-party images record author, license and source URL", () => {
    for (const credit of RECIPE_IMAGE_CREDITS) {
      if (credit.projectGenerated) {
        expect(credit.author).toBe("");
        expect(credit.sourceUrl).toBe("");
        continue;
      }
      expect(credit.author, credit.file).not.toBe("");
      expect(credit.sourceUrl, credit.file).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
      expect(credit.licenseUrl, credit.file).toMatch(/^https:\/\/creativecommons\.org\//);
      expect(credit.modifications, credit.file).not.toBe("");
      expect(credit.license, credit.file).not.toBe("");
    }
  });

  it("the attribution page lists every manifest entry", () => {
    const attribution = fs.readFileSync(
      path.join(process.cwd(), "public/recipes/ATTRIBUTION.md"),
      "utf8",
    );
    for (const credit of RECIPE_IMAGE_CREDITS) {
      expect(attribution, credit.file).toContain(`\`${credit.file}\``);
    }
  });

  it("no manifest entry points at a missing file", () => {
    for (const credit of RECIPE_IMAGE_CREDITS) {
      const file = path.join(process.cwd(), "public/recipes", credit.file);
      expect(fs.existsSync(file), credit.file).toBe(true);
    }
  });

  it("serves every photo as WebP and keeps no JPEG copy behind", () => {
    for (const recipe of RECIPE_SEED) {
      if (!recipe.imagePath) continue;
      expect(recipe.imagePath, recipe.id).toMatch(/\.webp$/);
    }
    const dir = path.join(process.cwd(), "public/recipes");
    const strays = fs.readdirSync(dir).filter((f) => /\.(jpe?g|png)$/i.test(f));
    expect(strays, "old raster copies left in public/recipes").toEqual([]);
  });

  it("keeps the photo folder small", () => {
    const dir = path.join(process.cwd(), "public/recipes");
    const totalBytes = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".webp"))
      .reduce((sum, f) => sum + fs.statSync(path.join(dir, f)).size, 0);
    // 40 photos must stay well under 6 MB so the repo and the mobile preview
    // stay light. WebP at quality 72 is roughly half the weight of JPEG.
    expect(totalBytes, "public/recipes is too heavy").toBeLessThan(6 * 1024 * 1024);
  });
});
