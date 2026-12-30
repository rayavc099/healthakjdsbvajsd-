/**
 * P2-T06 — the shared allergen vocabulary.
 *
 * The vocabulary is now shared: a recipe and a packaged product warn with
 * the SAME word, and the user's free-text allergies are mapped onto it
 * once. This suite checks the promises of the shared module itself.
 *
 * The P2-T02 behaviour of `matchUserAllergens` is checked in
 * `recipe-allergy.test.ts` — this file covers what the SHARED module adds
 * on top: the normalization, the filtering of unknown keys, and the
 * Persian labels.
 */
import { describe, expect, it } from "vitest";
import {
  ALLERGENS,
  ALLERGENS_FA,
  allergenConflicts,
  allergenLabelsFa,
  isAllergen,
  matchUserAllergens,
  normalizeAllergens,
} from "./allergens";

describe("P2-T06 — the shared allergen vocabulary", () => {
  it("knows exactly the nine allergens the product names", () => {
    expect(ALLERGENS).toEqual([
      "gluten",
      "dairy",
      "egg",
      "nuts",
      "peanut",
      "soy",
      "sesame",
      "fish",
      "shellfish",
    ]);
  });

  it("gives every allergen a Persian name", () => {
    for (const allergen of ALLERGENS) {
      expect(ALLERGENS_FA[allergen].length).toBeGreaterThan(0);
    }
    expect(ALLERGENS_FA.dairy).toBe("لبنیات");
    expect(ALLERGENS_FA.peanut).toBe("بادام‌زمینی");
  });

  it("recognizes a key of the vocabulary — and only those", () => {
    expect(isAllergen("gluten")).toBe(true);
    expect(isAllergen("unobtainium")).toBe(false);
    expect(isAllergen(null)).toBe(false);
    expect(isAllergen(42)).toBe(false);
  });

  it("drops an allergen it cannot name — a product never claims one", () => {
    expect(normalizeAllergens(["dairy", "unobtainium", "gluten"])).toEqual(["gluten", "dairy"]);
    expect(normalizeAllergens([])).toEqual([]);
  });

  it("puts the allergens in the vocabulary's order, whatever order they came in", () => {
    expect(normalizeAllergens(["soy", "dairy", "gluten"])).toEqual(["gluten", "dairy", "soy"]);
  });

  it("names them in Persian for the label", () => {
    expect(allergenLabelsFa(["dairy", "gluten"])).toEqual(["گلوتن", "لبنیات"]);
    expect(allergenLabelsFa(["unobtainium"])).toEqual([]);
  });

  it("reports only the allergens the product AND the user share", () => {
    expect(allergenConflicts(["dairy", "gluten"], ["gluten"])).toEqual(["gluten"]);
    expect(allergenConflicts(["dairy"], ["nuts"])).toEqual([]);
    expect(allergenConflicts([], ["dairy"])).toEqual([]);
  });

  it("maps the user's free-text entries onto the vocabulary", () => {
    expect(matchUserAllergens(["شیر"])).toEqual(["dairy"]);
    expect(matchUserAllergens(["بادام‌زمینی"])).toEqual(["peanut"]);
    expect(matchUserAllergens(["حساسیت ناشناخته"])).toEqual([]);
  });
});
