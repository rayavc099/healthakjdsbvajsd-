/**
 * P2-T10... no: P2-T01 — recipe domain tests.
 *
 * The nutrition math is the heart of the task, so it is checked against a
 * HAND calculation rather than against the app's own output.
 */
import { describe, expect, it } from "vitest";
import {
  allergenConflicts,
  computeRecipeNutrition,
  filterRecipes,
  isAdaptableForAllergens,
  missingIngredients,
  totalMinutes,
  validateRecipeIngredients,
  validateRecipeMeta,
  type NutrientSet,
  type RecipeFilterable,
} from "./recipe";

/** عدس‌پلو reference values: 148 kcal / 5.2 P / 26 C / 2.2 F per 100 g. */
const LENTIL_RICE: NutrientSet = { kcal: 148, proteinG: 5.2, carbsG: 26, fatG: 2.2, fiberG: 3.2 };
const OLIVE_OIL: NutrientSet = { kcal: 884, proteinG: 0, carbsG: 0, fatG: 100, fiberG: 0 };
const ONION: NutrientSet = { kcal: 40, proteinG: 1.1, carbsG: 9.3, fatG: 0.1, fiberG: 1.7 };

describe("computeRecipeNutrition", () => {
  it("sums the ingredients and divides by the number of servings", () => {
    // 300 g rice + 30 g oil + 100 g onion, 4 servings.
    const result = computeRecipeNutrition({
      servings: 4,
      ingredients: [
        { foodItemId: "food_adas_polo", ingredientNameFa: "عدس‌پلو", amountGrams: 300 },
        { foodItemId: "food_olive_oil", ingredientNameFa: "روغن زیتون", amountGrams: 30 },
        { foodItemId: "food_onion_raw", ingredientNameFa: "پیاز", amountGrams: 100 },
      ],
      per100gByFoodId: {
        food_adas_polo: LENTIL_RICE,
        food_olive_oil: OLIVE_OIL,
        food_onion_raw: ONION,
      },
    });

    // Hand calculation.
    expect(result.total.kcal).toBeCloseTo(148 * 3 + 884 * 0.3 + 40, 6); // 444 + 265.2 + 40
    expect(result.total.proteinG).toBeCloseTo(5.2 * 3 + 1.1, 6);
    expect(result.total.carbsG).toBeCloseTo(26 * 3 + 9.3, 6);
    expect(result.total.fatG).toBeCloseTo(2.2 * 3 + 100 * 0.3 + 0.1, 6);

    expect(result.perServing.kcal).toBeCloseTo(result.total.kcal / 4, 6);
    expect(result.perServing.proteinG).toBeCloseTo(result.total.proteinG / 4, 6);
    // fiber: 3.2 g/100 g of rice x 3 + 1.7 g/100 g of onion x 1, then / 4.
    expect(result.total.fiberG).toBeCloseTo(3.2 * 3 + 1.7, 6);
    expect(result.perServing.fiberG).toBeCloseTo((3.2 * 3 + 1.7) / 4, 6);
    expect(result.servings).toBe(4);
  });

  it("reproduces the known عدس‌پلو «پرس» figures when the recipe is one serving", () => {
    // One «پرس» of عدس‌پلو is 280 g -> 414.4 kcal (the same number the meal
    // service computes, from the same reference rows).
    const result = computeRecipeNutrition({
      servings: 1,
      ingredients: [{ foodItemId: "food_adas_polo", ingredientNameFa: "عدس‌پلو", amountGrams: 280 }],
      per100gByFoodId: { food_adas_polo: LENTIL_RICE },
    });
    expect(result.perServing.kcal).toBeCloseTo(414.4, 6);
    expect(result.perServing.proteinG).toBeCloseTo(14.56, 6);
    expect(result.perServing.carbsG).toBeCloseTo(72.8, 6);
    expect(result.perServing.fatG).toBeCloseTo(6.16, 6);
  });

  it("refuses to compute when a reference food is missing, rather than dropping it", () => {
    expect(() =>
      computeRecipeNutrition({
        servings: 2,
        ingredients: [{ foodItemId: "food_unknown", ingredientNameFa: "نامعلوم", amountGrams: 100 }],
        per100gByFoodId: { food_adas_polo: LENTIL_RICE },
      }),
    ).toThrow(/missing reference nutrients/);
  });

  it("rejects a recipe with no servings", () => {
    expect(() =>
      computeRecipeNutrition({
        servings: 0,
        ingredients: [{ foodItemId: "food_adas_polo", ingredientNameFa: "عدس‌پلو", amountGrams: 100 }],
        per100gByFoodId: { food_adas_polo: LENTIL_RICE },
      }),
    ).toThrow();
  });
});

describe("validateRecipeMeta", () => {
  it("accepts a well-formed recipe", () => {
    expect(
      validateRecipeMeta({
        servings: 4,
        difficulty: "easy",
        dietTags: ["vegetarian", "iranian"],
        allergens: ["dairy"],
        prepMinutes: 15,
        cookMinutes: 40,
      }),
    ).toEqual([]);
  });

  it("rejects a bad difficulty, an unknown tag and a bad serving count", () => {
    const issues = validateRecipeMeta({
      servings: 0,
      difficulty: "impossible",
      dietTags: ["keto"],
      allergens: ["peanut", "unknown"],
    });
    expect(issues).toHaveLength(4);
    expect(issues.join(" ")).toMatch(/servings/);
    expect(issues.join(" ")).toMatch(/difficulty/);
    expect(issues.join(" ")).toMatch(/diet tag/);
    expect(issues.join(" ")).toMatch(/allergen/);
  });

  it("rejects an absurd duration", () => {
    expect(validateRecipeMeta({ servings: 2, prepMinutes: 5000 })).toHaveLength(1);
  });
});

describe("validateRecipeIngredients", () => {
  const known = new Set(["food_adas_polo", "food_olive_oil"]);

  it("accepts ingredients that all point at reference foods", () => {
    expect(
      validateRecipeIngredients(
        [
          { foodItemId: "food_adas_polo", ingredientNameFa: "عدس‌پلو", amountGrams: 300 },
          { foodItemId: "food_olive_oil", ingredientNameFa: "روغن", amountGrams: 30 },
        ],
        known,
      ),
    ).toEqual([]);
  });

  it("rejects an unknown reference food", () => {
    const issues = validateRecipeIngredients(
      [{ foodItemId: "food_fake", ingredientNameFa: "چیزی", amountGrams: 100 }],
      known,
    );
    expect(issues.join(" ")).toMatch(/unknown reference food/);
  });

  it("rejects a non-positive amount and a missing name", () => {
    const issues = validateRecipeIngredients(
      [{ foodItemId: "food_adas_polo", ingredientNameFa: "", amountGrams: 0 }],
      known,
    );
    expect(issues).toHaveLength(2);
  });
});

describe("totalMinutes", () => {
  it("adds prep and cook time", () => {
    expect(totalMinutes({ prepMinutes: 15, cookMinutes: 40 })).toBe(55);
  });

  it("is null when the recipe declares no time at all", () => {
    expect(totalMinutes({ prepMinutes: null, cookMinutes: null })).toBeNull();
  });

  it("uses the declared side when only one is present", () => {
    expect(totalMinutes({ prepMinutes: 10, cookMinutes: null })).toBe(10);
    expect(totalMinutes({ prepMinutes: null, cookMinutes: 25 })).toBe(25);
  });
});

/* ---------------------------------------------------------------- filters */

function fakeRecipe(overrides: Partial<RecipeFilterable> & { id: string }): RecipeFilterable {
  return {
    prepMinutes: 10,
    cookMinutes: 20,
    difficulty: "easy",
    dietTags: ["vegetarian"],
    servings: 2,
    ingredients: [
      { foodItemId: "food_a", ingredientNameFa: "الف", amountGrams: 100 },
      { foodItemId: "food_b", ingredientNameFa: "ب", amountGrams: 100 },
    ],
    perServing: { kcal: 300, proteinG: 10, carbsG: 30, fatG: 10, fiberG: 3 },
    ...overrides,
  };
}

describe("filterRecipes", () => {
  const recipes = [
    fakeRecipe({ id: "r1", dietTags: ["vegetarian", "iranian"], cookMinutes: 20, prepMinutes: 10 }),
    fakeRecipe({ id: "r2", dietTags: ["vegan"], difficulty: "hard", cookMinutes: 90, prepMinutes: 30 }),
    fakeRecipe({
      id: "r3",
      dietTags: ["vegetarian"],
      perServing: { kcal: 700, proteinG: 30, carbsG: 70, fatG: 20, fiberG: 5 },
    }),
  ];

  it("filters by diet tag", () => {
    expect(filterRecipes(recipes, { dietTag: "vegan" }).map((r) => r.id)).toEqual(["r2"]);
  });

  it("filters by total time", () => {
    expect(filterRecipes(recipes, { maxMinutes: 40 }).map((r) => r.id)).toEqual(["r1", "r3"]);
  });

  it("filters by difficulty", () => {
    expect(filterRecipes(recipes, { difficulty: "hard" }).map((r) => r.id)).toEqual(["r2"]);
  });

  it("filters by max kcal per serving", () => {
    expect(filterRecipes(recipes, { maxKcalPerServing: 500 }).map((r) => r.id)).toEqual(["r1", "r2"]);
  });

  it("keeps a recipe whose time is unknown when filtering by max minutes", () => {
    const unknown = fakeRecipe({ id: "r4", prepMinutes: null, cookMinutes: null });
    expect(filterRecipes([unknown], { maxMinutes: 10 }).map((r) => r.id)).toEqual(["r4"]);
  });

  it("requires EVERY ingredient to be on hand by default", () => {
    const have = ["food_a"];
    expect(filterRecipes(recipes, { availableFoodIds: have }).map((r) => r.id)).toEqual([]);
    expect(
      filterRecipes(recipes, { availableFoodIds: have, maxMissingIngredients: 1 }).map((r) => r.id),
    ).toEqual(["r1", "r2", "r3"]);
  });

  it("does not filter by availability when no ingredient list is given", () => {
    expect(filterRecipes(recipes, {}).map((r) => r.id)).toEqual(["r1", "r2", "r3"]);
  });
});

describe("missingIngredients", () => {
  it("lists the ingredients the user does not have", () => {
    const recipe = fakeRecipe({ id: "r1" });
    const missing = missingIngredients(recipe, ["food_a"]);
    expect(missing.map((i) => i.foodItemId)).toEqual(["food_b"]);
  });

  it("returns nothing when everything is on hand", () => {
    const recipe = fakeRecipe({ id: "r1" });
    expect(missingIngredients(recipe, ["food_a", "food_b"])).toEqual([]);
  });
});

describe("allergenConflicts", () => {
  it("intersects the recipe's allergens with the user's", () => {
    expect(allergenConflicts(["dairy", "gluten"], ["gluten", "nuts"])).toEqual(["gluten"]);
  });

  it("is empty when there is no overlap", () => {
    expect(allergenConflicts(["dairy"], ["nuts"])).toEqual([]);
  });
});

describe("isAdaptableForAllergens", () => {
  it("is true when the recipe conflicts with nothing", () => {
    expect(isAdaptableForAllergens(["dairy"], ["nuts"], [])).toBe(true);
  });

  it("is false when a conflicting recipe has no substitutes at all", () => {
    expect(isAdaptableForAllergens(["dairy"], ["dairy"], [])).toBe(false);
  });

  it("is true when there is enough substitution coverage", () => {
    const subs = [
      { ingredientNameFa: "ماست", foodItemId: "food_yogurt_greek_lowfat", nameFa: "ماست یونانی" },
      { ingredientNameFa: "کره", foodItemId: "food_olive_oil", nameFa: "روغن زیتون" },
    ];
    expect(isAdaptableForAllergens(["dairy", "gluten"], ["dairy", "gluten"], subs)).toBe(true);
    expect(isAdaptableForAllergens(["dairy", "gluten"], ["dairy", "gluten"], subs.slice(0, 1))).toBe(false);
  });
});
