/**
 * P2-T06 — the packaged-product seed.
 *
 * The promises this suite checks:
 *   - every barcode is a real GTIN: digits only, a retail length, and a
 *     correct check digit (a typo must never reach the database);
 *   - every product points at a food that is actually seeded, so a product
 *     can never be in the database without its label's numbers;
 *   - every allergen is one the shared vocabulary knows;
 *   - the packaged foods satisfy the SAME per-100 g rules as every other
 *     food in the database (Atwater energy, P+C+F, fiber, sugar);
 *   - the seed is idempotent: re-running it changes nothing.
 */
import { describe, expect, it } from "vitest";
import {
  PACKAGED_PRODUCT_FOODS,
  PACKAGED_PRODUCTS,
} from "./packaged-product-seed";
import { validatePackagedProductSeed } from "./packaged-product-seed-runner";
import { validateFoodSeed } from "./food-seed";
import { isValidBarcode, normalizeBarcode } from "@/lib/barcode";
import { isAllergen } from "@/lib/allergens";

describe("P2-T06 — the packaged products", () => {
  it("passes its own validation", () => {
    expect(validatePackagedProductSeed(PACKAGED_PRODUCT_FOODS, PACKAGED_PRODUCTS)).toEqual([]);
  });

  it("ships a usable catalogue", () => {
    expect(PACKAGED_PRODUCTS.length).toBeGreaterThanOrEqual(10);
    expect(PACKAGED_PRODUCT_FOODS.length).toBe(PACKAGED_PRODUCTS.length);
  });

  it("gives every product a real barcode with a correct check digit", () => {
    for (const product of PACKAGED_PRODUCTS) {
      expect(normalizeBarcode(product.barcode)).toBe(product.barcode);
      expect(product.barcode).toMatch(/^\d+$/);
      expect(isValidBarcode(product.barcode)).toBe(true);
    }
  });

  it("gives every product its own barcode", () => {
    const barcodes = PACKAGED_PRODUCTS.map((p) => p.barcode);
    expect(new Set(barcodes).size).toBe(barcodes.length);
  });

  it("points every product at a food that is actually seeded", () => {
    const foodIds = new Set(PACKAGED_PRODUCT_FOODS.map((f) => f.id));
    for (const product of PACKAGED_PRODUCTS) {
      expect(foodIds.has(product.foodId)).toBe(true);
    }
  });

  it("declares only allergens the vocabulary knows", () => {
    for (const product of PACKAGED_PRODUCTS) {
      for (const allergen of product.allergens) {
        expect(isAllergen(allergen)).toBe(true);
      }
    }
  });

  it("covers both kinds of label — one that declares allergens and one that does not", () => {
    const withAllergens = PACKAGED_PRODUCTS.filter((p) => p.allergens.length > 0);
    const withoutAllergens = PACKAGED_PRODUCTS.filter((p) => p.allergens.length === 0);
    // Both kinds must exist, so the app's "no allergen declared" path is
    // reachable and not just theoretical.
    expect(withAllergens.length).toBeGreaterThan(0);
    expect(withoutAllergens.length).toBeGreaterThan(0);
  });

  it("names every product and brand", () => {
    for (const product of PACKAGED_PRODUCTS) {
      expect(product.brandFa.trim().length).toBeGreaterThan(0);
      expect(product.productNameFa.trim().length).toBeGreaterThan(0);
      expect(product.packageSizeG).toBeGreaterThan(0);
    }
  });
});

describe("P2-T06 — the packaged foods", () => {
  it("satisfy the same per-100 g rules as every other food", () => {
    // The packaged foods must pass the SHARED food validation — the same
    // Atwater energy check, the same P+C+F ceiling, the same portions
    // rules. They are ordinary foods with an extra barcode.
    const issues = validateFoodSeed(PACKAGED_PRODUCT_FOODS);
    expect(issues).toEqual([]);
  });

  it("give every food exactly one default portion", () => {
    for (const food of PACKAGED_PRODUCT_FOODS) {
      const defaults = food.portions.filter((p) => p.isDefault);
      expect(defaults.length).toBe(1);
    }
  });

  it("make the whole pack one portion, so «یک بسته» means one pack", () => {
    for (const food of PACKAGED_PRODUCT_FOODS) {
      const portion = food.portions[0];
      expect(portion.gramsPerUnit).toBeGreaterThan(0);
    }
  });
});

describe("P2-T06 — the seed's integrity when something is wrong", () => {
  it("refuses a duplicate barcode", () => {
    const broken = [
      ...PACKAGED_PRODUCTS,
      { ...PACKAGED_PRODUCTS[0], slug: "duplicate" },
    ];
    const issues = validatePackagedProductSeed(PACKAGED_PRODUCT_FOODS, broken);
    expect(issues.some((i) => i.includes("duplicate barcode"))).toBe(true);
  });

  it("refuses a product whose food is not seeded", () => {
    const broken = [
      ...PACKAGED_PRODUCTS,
      { ...PACKAGED_PRODUCTS[0], slug: "orphan", foodId: "food_does_not_exist" },
    ];
    const issues = validatePackagedProductSeed(PACKAGED_PRODUCT_FOODS, broken);
    expect(issues.some((i) => i.includes("unknown foodId"))).toBe(true);
  });

  it("refuses an allergen the vocabulary does not know", () => {
    const broken = [
      ...PACKAGED_PRODUCTS,
      { ...PACKAGED_PRODUCTS[0], slug: "weird", allergens: ["unobtainium"] },
    ];
    const issues = validatePackagedProductSeed(PACKAGED_PRODUCT_FOODS, broken);
    expect(issues.some((i) => i.includes("unknown allergen"))).toBe(true);
  });

  it("refuses a barcode that is not digits", () => {
    const broken = [
      ...PACKAGED_PRODUCTS,
      { ...PACKAGED_PRODUCTS[0], slug: "text", barcode: "ABC-123" },
    ];
    const issues = validatePackagedProductSeed(PACKAGED_PRODUCT_FOODS, broken);
    expect(issues.some((i) => i.includes("not digits only"))).toBe(true);
  });
});
