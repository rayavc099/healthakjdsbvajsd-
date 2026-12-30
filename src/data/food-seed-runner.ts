/**
 * Reusable reference-food seeding (P1-T03).
 *
 * Extracted from seed.ts so integration tests can seed the same reference data
 * into a throwaway database. Idempotent: stable ids + upserts.
 */
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema";
import { ALL_FOODS, validateFoodSeed } from "./food-seed";
import { FOOD_SEED_VERSION, type SeedFood } from "./food-seed.types";
import { faSearchKey, normalizeFaText } from "../lib/fa";

export const SOURCE_ID_BY_KEY: Record<string, string> = {
  usda: "src_usda",
  openfoodfacts: "src_openfoodfacts",
  internal_ir: "src_internal_ir",
  user: "src_user",
};

/** SeedNutrients field -> food_nutrients row (key, unit). Core five always present. */
export function nutrientRows(food: SeedFood): Array<[string, number, string]> {
  const n = food.nutrients;
  const rows: Array<[string, number, string]> = [
    ["energy_kcal", n.kcal, "kcal"],
    ["protein_g", n.proteinG, "g"],
    ["carbs_g", n.carbsG, "g"],
    ["fat_g", n.fatG, "g"],
    ["fiber_g", n.fiberG, "g"],
  ];
  if (n.sugarG !== undefined) rows.push(["sugar_g", n.sugarG, "g"]);
  if (n.saturatedFatG !== undefined) rows.push(["saturated_fat_g", n.saturatedFatG, "g"]);
  if (n.sodiumMg !== undefined) rows.push(["sodium_mg", n.sodiumMg, "mg"]);
  if (n.potassiumMg !== undefined) rows.push(["potassium_mg", n.potassiumMg, "mg"]);
  if (n.calciumMg !== undefined) rows.push(["calcium_mg", n.calciumMg, "mg"]);
  if (n.ironMg !== undefined) rows.push(["iron_mg", n.ironMg, "mg"]);
  if (n.vitaminCMg !== undefined) rows.push(["vitamin_c_mg", n.vitaminCMg, "mg"]);
  return rows;
}

export async function seedFoods(db: BetterSQLite3Database<typeof schema>) {
  const issues = validateFoodSeed(ALL_FOODS);
  if (issues.length > 0) {
    throw new Error(`food seed validation failed:\n- ${issues.join("\n- ")}`);
  }
  let nutrientCount = 0;
  let portionCount = 0;
  let aliasCount = 0;

  for (const food of ALL_FOODS) {
    const sourceId = SOURCE_ID_BY_KEY[food.sourceKey];
    const itemValues = {
      id: food.id,
      nameFa: food.nameFa,
      nameEn: food.nameEn,
      searchKey: faSearchKey(food.nameFa),
      category: food.category,
      preparationMethod: food.preparationMethod,
      ownerUserId: null,
      visibility: "reference",
      verificationStatus: food.verificationStatus,
      verifiedBy: null,
      sourceId,
      sourceRef: food.sourceRef,
      sourceVersion: FOOD_SEED_VERSION,
      isActive: true,
    };
    await db
      .insert(schema.foodItems)
      .values(itemValues)
      .onConflictDoUpdate({
        target: schema.foodItems.id,
        set: { ...itemValues, id: undefined },
      });

    for (const [key, amount, unit] of nutrientRows(food)) {
      nutrientCount += 1;
      await db
        .insert(schema.foodNutrients)
        .values({
          id: `${food.id}__${key}`,
          foodItemId: food.id,
          nutrientKey: key,
          amountPer100g: amount,
          unit,
          sourceId,
          sourceVersion: FOOD_SEED_VERSION,
          confidence: food.confidence,
        })
        .onConflictDoUpdate({
          target: [schema.foodNutrients.foodItemId, schema.foodNutrients.nutrientKey],
          set: { amountPer100g: amount, unit, sourceId, sourceVersion: FOOD_SEED_VERSION, confidence: food.confidence },
        });
    }

    for (const p of food.portions) {
      portionCount += 1;
      await db
        .insert(schema.foodPortions)
        .values({
          id: `${food.id}__${p.unit}`,
          foodItemId: food.id,
          unit: p.unit,
          labelFa: p.labelFa,
          gramsPerUnit: p.gramsPerUnit,
          mlPerUnit: p.mlPerUnit,
          isDefault: p.isDefault,
        })
        .onConflictDoUpdate({
          target: [schema.foodPortions.foodItemId, schema.foodPortions.unit],
          set: { labelFa: p.labelFa, gramsPerUnit: p.gramsPerUnit, mlPerUnit: p.mlPerUnit, isDefault: p.isDefault },
        });
    }

    const seenNormalized = new Set<string>();
    let aliasIndex = 0;
    for (const alias of food.aliases) {
      const normalizedAlias = normalizeFaText(alias);
      if (!normalizedAlias || seenNormalized.has(normalizedAlias)) continue;
      seenNormalized.add(normalizedAlias);
      aliasCount += 1;
      await db
        .insert(schema.foodAliases)
        .values({
          id: `${food.id}__alias_${aliasIndex++}`,
          foodItemId: food.id,
          alias,
          normalizedAlias,
          searchKey: faSearchKey(alias),
        })
        .onConflictDoUpdate({
          target: schema.foodAliases.id,
          set: { alias, normalizedAlias, searchKey: faSearchKey(alias) },
        });
    }
  }
  return { nutrientCount, portionCount, aliasCount };
}
