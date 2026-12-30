/**
 * P2-T02 — the user's own allergy entries mapped onto the recipe allergen
 * vocabulary.
 *
 * The onboarding stores free text («شیر», «مغزها (بادام، گردو…)», or anything
 * the user types), so the mapping has to be careful: it may name a conflict,
 * but it must never invent one.
 */
import { describe, expect, it } from "vitest";
import { matchUserAllergens } from "./recipe";

describe("matchUserAllergens", () => {
  it("maps the Persian onboarding labels onto the recipe vocabulary", () => {
    expect(matchUserAllergens(["شیر"])).toEqual(["dairy"]);
    expect(matchUserAllergens(["تخم‌مرغ"])).toEqual(["egg"]);
    expect(matchUserAllergens(["گلوتن"])).toEqual(["gluten"]);
    expect(matchUserAllergens(["سویا"])).toEqual(["soy"]);
  });

  it("maps the compound nut label onto `nuts`", () => {
    expect(matchUserAllergens(["مغزها (بادام، گردو…)"])).toEqual(["nuts"]);
  });

  it("keeps peanut separate from the other nuts", () => {
    // «بادام‌زمینی» must not be reported as a generic nut allergy.
    expect(matchUserAllergens(["بادام‌زمینی"])).toEqual(["peanut"]);
    expect(matchUserAllergens(["بادام"])).toEqual(["nuts"]);
  });

  it("maps the English entries too", () => {
    expect(matchUserAllergens(["dairy", "egg"])).toEqual(["dairy", "egg"]);
  });

  it("ignores an entry that names no allergen we know", () => {
    expect(matchUserAllergens(["کربوهیدرات"])).toEqual([]);
    expect(matchUserAllergens(["حساسیت ناشناخته"])).toEqual([]);
  });

  it("ignores empty entries", () => {
    expect(matchUserAllergens(["", "   "])).toEqual([]);
    expect(matchUserAllergens([])).toEqual([]);
  });

  it("names each allergen only once", () => {
    expect(matchUserAllergens(["شیر", "milk", "لبنیات"])).toEqual(["dairy"]);
  });

  it("does not match a word that merely contains a fragment", () => {
    // «سویا» is a substring of nothing here, but «ماست» is dairy while
    // «خامه» is too — both are real dairy words.
    expect(matchUserAllergens(["خامه"])).toEqual(["dairy"]);
    // «ترشی» is not sesame.
    expect(matchUserAllergens(["ترشیجات"])).toEqual([]);
  });
});
