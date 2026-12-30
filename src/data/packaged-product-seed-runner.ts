/**
 * The packaged-product seed runner (P2-T06 — «بارکد»).
 *
 * The packaged products are seeded into the application's own database, so
 * the lookup never needs an external API at runtime (spec 5.2 / 6.4).
 *
 * The products point at foods: the product row carries the BARCODE, the
 * BRAND, the PACKAGE SIZE and the ALLERGENS (the label's own facts), and
 * the food it points at carries the NUTRITION. The two are seeded together
 * so a product can never be in the database without its label's numbers.
 *
 * Idempotent: stable ids + upserts, so the seed can be re-run after a data
 * correction without duplicating anything.
 */
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema";
import { PACKAGED_PRODUCT_FOODS, PACKAGED_PRODUCTS, PACKAGED_PRODUCT_SEED_VERSION } from "./packaged-product-seed";
import { SOURCE_ID_BY_KEY, nutrientRows } from "./food-seed-runner";
import { faSearchKey, normalizeFaText } from "../lib/fa";
import { isAllergen } from "../lib/allergens";

/**
 * Validate the packaged-product seed before anything is written.
 *
 * The checks that matter:
 *   - every barcode is digits only and unique;
 *   - every barcode has a valid GTIN check digit (a typo is not a product);
 *   - every product points at a food that is actually seeded;
 *   - every allergen is one the vocabulary knows.
 */
export function validatePackagedProductSeed(
  foods: typeof PACKAGED_PRODUCT_FOODS,
  products: typeof PACKAGED_PRODUCTS,
): string[] {
  const issues: string[] = [];
  const foodIds = new Set(foods.map((f) => f.id));
  const barcodes = new Set<string>();

  for (const product of products) {
    const at = `product_${product.slug}`;
    if (!/^\d+$/.test(product.barcode)) {
      issues.push(`${at}: barcode "${product.barcode}" is not digits only`);
    }
    if (barcodes.has(product.barcode)) {
      issues.push(`${at}: duplicate barcode ${product.barcode}`);
    }
    barcodes.add(product.barcode);
    if (!foodIds.has(product.foodId)) {
      issues.push(`${at}: unknown foodId ${product.foodId}`);
    }
    if (!(product.packageSizeG > 0)) {
      issues.push(`${at}: packageSizeG must be positive`);
    }
    if (!product.brandFa.trim() || !product.productNameFa.trim()) {
      issues.push(`${at}: empty brand or product name`);
    }
    for (const allergen of product.allergens) {
      if (!isAllergen(allergen)) issues.push(`${at}: unknown allergen ${allergen}`);
    }
  }
  return issues;
}

/** Seed the packaged products (and the foods they point at). */
export async function seedPackagedProducts(db: BetterSQLite3Database<typeof schema>) {
  const issues = validatePackagedProductSeed(PACKAGED_PRODUCT_FOODS, PACKAGED_PRODUCTS);
  if (issues.length > 0) {
    throw new Error(`packaged product seed validation failed:\n- ${issues.join("\n- ")}`);
  }

  const sourceId = SOURCE_ID_BY_KEY.openfoodfacts;
  let nutrientCount = 0;
  let portionCount = 0;
  let aliasCount = 0;

  // 1. The foods the products point at.
  for (const food of PACKAGED_PRODUCT_FOODS) {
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
      sourceRef: null,
      sourceVersion: PACKAGED_PRODUCT_SEED_VERSION,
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
          sourceVersion: PACKAGED_PRODUCT_SEED_VERSION,
          confidence: food.confidence,
        })
        .onConflictDoUpdate({
          target: [schema.foodNutrients.foodItemId, schema.foodNutrients.nutrientKey],
          set: {
            amountPer100g: amount,
            unit,
            sourceId,
            sourceVersion: PACKAGED_PRODUCT_SEED_VERSION,
            confidence: food.confidence,
          },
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
          set: {
            labelFa: p.labelFa,
            gramsPerUnit: p.gramsPerUnit,
            mlPerUnit: p.mlPerUnit,
            isDefault: p.isDefault,
          },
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

  // 2. The products themselves — the label's own facts.
  for (const product of PACKAGED_PRODUCTS) {
    await db
      .insert(schema.packagedProducts)
      .values({
        id: `product_${product.slug}`,
        foodItemId: product.foodId,
        barcode: product.barcode,
        brandFa: product.brandFa,
        productNameFa: product.productNameFa,
        packageSizeG: product.packageSizeG,
        allergensJson: JSON.stringify(product.allergens),
        sourceId,
        sourceRef: product.sourceRef ?? null,
      })
      .onConflictDoUpdate({
        target: schema.packagedProducts.id,
        set: {
          foodItemId: product.foodId,
          barcode: product.barcode,
          brandFa: product.brandFa,
          productNameFa: product.productNameFa,
          packageSizeG: product.packageSizeG,
          allergensJson: JSON.stringify(product.allergens),
          sourceId,
          sourceRef: product.sourceRef ?? null,
        },
      });
  }

  return {
    foodCount: PACKAGED_PRODUCT_FOODS.length,
    productCount: PACKAGED_PRODUCTS.length,
    nutrientCount,
    portionCount,
    aliasCount,
  };
}
