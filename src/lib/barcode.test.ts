/**
 * P2-T06 — the barcode domain.
 *
 * The promises this suite checks:
 *   - a barcode is a number, not a string: digits only, a real length, a
 *     right check digit;
 *   - a code that is not in our database is NOT a product;
 *   - the label shows the numbers per 100 g AND per the pack's own unit,
 *     and the two agree;
 *   - the allergens are the LABEL's own list, and a missing declaration is
 *     never reported as "safe".
 */
import { describe, expect, it } from "vitest";
import {
  allergenWarningFa,
  BARCODE_LENGTHS,
  buildNutritionLabel,
  gtinCheckDigit,
  isValidBarcode,
  normalizeBarcode,
  productAllergenConflicts,
  productAllergenLabelsFa,
  productAllergens,
  validateBarcode,
} from "./barcode";

describe("P2-T06 — the barcode itself", () => {
  it("cleans what the user or the scanner typed", () => {
    expect(normalizeBarcode("4062139005864")).toBe("4062139005864");
    expect(normalizeBarcode(" 406 213 900 5864 ")).toBe("4062139005864");
    expect(normalizeBarcode("406-213-900-5864")).toBe("4062139005864");
    // Persian digits are the same digits.
    expect(normalizeBarcode("۴۰۶۲۱۳۹۰۰۵۸۶۴")).toBe("4062139005864");
    expect(normalizeBarcode("٤٠٦٢١٣٩٠٠٥٨٦٤")).toBe("4062139005864");
    expect(normalizeBarcode("")).toBe("");
  });

  it("computes the GTIN check digit the way the standard says", () => {
    // Real retail codes — EAN-13, UPC-A, EAN-8 and an ISBN.
    expect(gtinCheckDigit("400638133393")).toBe(1);
    expect(gtinCheckDigit("03600029145")).toBe(2);
    expect(gtinCheckDigit("9638507")).toBe(4);
    expect(gtinCheckDigit("978020137962")).toBe(4);
  });

  it("accepts the retail formats and refuses the rest", () => {
    expect(BARCODE_LENGTHS).toEqual([8, 12, 13, 14]);
    expect(isValidBarcode("4062139005864")).toBe(true);
    expect(isValidBarcode("20047559")).toBe(true);
    expect(isValidBarcode("5449000000996")).toBe(true);
    // Right length, wrong check digit.
    expect(isValidBarcode("4062139005865")).toBe(false);
    // A length that is not a retail format.
    expect(isValidBarcode("123456789")).toBe(false);
    expect(isValidBarcode("123456789012345")).toBe(false);
    expect(isValidBarcode("")).toBe(false);
  });

  it("explains WHY a code was refused, in Persian", () => {
    const empty = validateBarcode("");
    expect(empty.valid).toBe(false);
    expect(empty.problem).toBe("empty");
    expect(empty.messageFa).toContain("بارکد");

    const format = validateBarcode("123456789");
    expect(format.problem).toBe("format");

    const check = validateBarcode("4062139005865");
    expect(check.problem).toBe("check-digit");
    expect(check.messageFa).toContain("رقم کنترلی");

    const good = validateBarcode(" 406 213 900 5864 ");
    expect(good.valid).toBe(true);
    expect(good.digits).toBe("4062139005864");
    expect(good.messageFa).toBeUndefined();
  });
});

describe("P2-T06 — the nutrition label", () => {
  const per100g = {
    energy_kcal: 526,
    protein_g: 6.6,
    carbs_g: 51,
    sugar_g: 0.7,
    fat_g: 32,
    saturated_fat_g: 2.4,
    fiber_g: 4.5,
    sodium_mg: 440,
  };

  it("shows the numbers per 100 g and per the pack's own unit, and they agree", () => {
    const label = buildNutritionLabel({
      per100g,
      grams: 150,
      unit: "piece",
      unitLabelFa: "بسته",
    });

    const kcalPer100 = label.per100g.find((l) => l.nameFa === "انرژی");
    const kcalPerUnit = label.perUnit.find((l) => l.nameFa === "انرژی");
    expect(kcalPer100?.amount).toBe(526);
    // 150 g is one and a half times 100 g.
    expect(kcalPerUnit?.amount).toBe(789);
    expect(kcalPerUnit?.unit).toBe("kcal");

    expect(label.unitGrams).toBe(150);
    expect(label.unitLabelFa).toBe("بسته");
  });

  it("keeps the two blocks in step for EVERY line", () => {
    const label = buildNutritionLabel({ per100g, grams: 150, unit: "piece", unitLabelFa: "بسته" });
    expect(label.per100g.length).toBe(label.perUnit.length);
    label.per100g.forEach((line, index) => {
      const perUnit = label.perUnit[index];
      expect(perUnit.nameFa).toBe(line.nameFa);
      expect(perUnit.amount).toBeCloseTo(Math.round(line.amount * 1.5 * 10) / 10, 1);
    });
  });

  it("shows zero — never a blank — for a nutrient the label does not carry", () => {
    const label = buildNutritionLabel({
      per100g: { energy_kcal: 100 },
      grams: 100,
      unit: "piece",
      unitLabelFa: "بسته",
    });
    const protein = label.per100g.find((l) => l.nameFa === "پروتئین");
    expect(protein?.amount).toBe(0);
  });
});

describe("P2-T06 — the allergens", () => {
  it("keeps only the allergens the vocabulary knows", () => {
    expect(productAllergens(["gluten", "dairy", "unknown-thing"])).toEqual(["gluten", "dairy"]);
    expect(productAllergens([])).toEqual([]);
  });

  it("names them in Persian, in the vocabulary's order", () => {
    // The order is the vocabulary's, not the order the pack happened to
    // print them in — so the same product always reads the same way.
    expect(productAllergenLabelsFa(["peanut", "gluten", "soy"])).toEqual([
      "گلوتن",
      "بادام‌زمینی",
      "سویا",
    ]);
  });

  it("reports a conflict only when the product really declares it", () => {
    expect(productAllergenConflicts(["dairy", "gluten"], ["gluten"])).toEqual(["gluten"]);
    expect(productAllergenConflicts(["dairy"], ["nuts"])).toEqual([]);
    expect(productAllergenConflicts([], ["dairy"])).toEqual([]);
  });

  it("never claims a product is safe when the label said nothing", () => {
    const warning = allergenWarningFa({ declared: [], conflicts: [] });
    expect(warning).toContain("اعلام نشده");
    // It says the declaration is missing AND says that is not a safety
    // certificate — the opposite of a false reassurance.
    expect(warning).toContain("بی‌خطر بودن آن نیست");
    expect(warning).not.toContain("مواد حساسیت‌زای اعلام‌شده");
  });

  it("warns by name when the product conflicts with the user's allergies", () => {
    const warning = allergenWarningFa({
      declared: ["dairy", "gluten"],
      conflicts: ["dairy"],
    });
    expect(warning).toContain("هشدار");
    expect(warning).toContain("لبنیات");
    expect(warning).toContain("گلوتن");
  });

  it("lists the declared allergens without a warning when there is no conflict", () => {
    const warning = allergenWarningFa({ declared: ["gluten"], conflicts: [] });
    expect(warning).toContain("گلوتن");
    expect(warning).not.toContain("هشدار");
  });
});
