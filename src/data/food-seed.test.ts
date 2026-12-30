import { describe, expect, it } from "vitest";
import { ALL_FOODS, foodSeedStats, validateFoodSeed } from "./food-seed";

describe("food seed v1 (P1-T03)", () => {
  it("meets the >=150 items target with >=50 Iranian items", () => {
    const stats = foodSeedStats();
    expect(stats.total).toBeGreaterThanOrEqual(150);
    expect(stats.iranian).toBeGreaterThanOrEqual(50);
  });

  it("passes full integrity validation (16 spec fields, portions, aliases)", () => {
    expect(validateFoodSeed(ALL_FOODS)).toEqual([]);
  });

  it("keeps raw and cooked forms as separate items (spec 5.3)", () => {
    const ids = new Set(ALL_FOODS.map((f) => f.id));
    for (const pair of [
      ["food_rice_white_raw", "food_rice_white_cooked"],
      ["food_lentils_raw", "food_lentils_cooked"],
      ["food_chickpeas_raw", "food_chickpeas_cooked"],
      ["food_pasta_raw", "food_pasta_cooked"],
      ["food_potato_raw", "food_potato_boiled"],
      ["food_chicken_breast_raw", "food_chicken_breast_grilled"],
    ] as const) {
      expect(ids.has(pair[0]), pair[0]).toBe(true);
      expect(ids.has(pair[1]), pair[1]).toBe(true);
    }
    // cooked rice is far less energy-dense per 100g than raw (water uptake)
    const byId = new Map(ALL_FOODS.map((f) => [f.id, f]));
    expect(byId.get("food_rice_white_cooked")!.nutrients.kcal).toBeLessThan(
      byId.get("food_rice_white_raw")!.nutrients.kcal,
    );
    expect(byId.get("food_lentils_cooked")!.nutrients.kcal).toBeLessThan(
      byId.get("food_lentils_raw")!.nutrients.kcal,
    );
  });

  it("every food has a source, a verification label and Persian aliases", () => {
    for (const f of ALL_FOODS) {
      expect(["usda", "internal_ir", "openfoodfacts"]).toContain(f.sourceKey);
      expect(["verified", "estimated"]).toContain(f.verificationStatus);
      expect(f.aliases.length).toBeGreaterThanOrEqual(1);
      expect(f.portions.some((p) => p.isDefault)).toBe(true);
    }
  });

  it("covers the core categories", () => {
    const cats = new Set(ALL_FOODS.map((f) => f.category));
    for (const c of ["grain", "meat", "dairy", "legume", "vegetable", "fruit", "nut", "oil", "drink", "iranian", "packaged"]) {
      expect(cats.has(c as never), c).toBe(true);
    }
  });
});
