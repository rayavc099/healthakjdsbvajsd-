/**
 * P2-T05 — the photo-logging domain (pure).
 *
 * The rules under test are the SAFETY rules of the product:
 *   - a photo never yields an exact weight (every line has a range);
 *   - a photo never reveals a hidden ingredient (oil/sauce become questions);
 *   - the analysis always names its source and its confidence;
 *   - nothing is logged until the user confirms.
 */
import { describe, expect, it } from "vitest";
import {
  analysisSourceLabelFa,
  buildSimulatorProposal,
  confidenceLabelFa,
  formatPhotoRange,
  hiddenRange,
  isHiddenCategory,
  isValidPortions,
  pickEditableUnit,
  roundToStep,
  validatePhotoCorrections,
  visibleRange,
  DISH_CONFIDENCE_FREE_TEXT,
  DISH_CONFIDENCE_KNOWN,
  PHOTO_SIMULATOR_VERSION,
  type SimulatorIngredient,
} from "./photo-analysis";

const lentils: SimulatorIngredient = {
  foodItemId: "food_lentils_raw",
  nameFa: "عدس",
  amountGrams: 250,
  recipeServings: 4,
  category: "legume",
  portions: [{ unit: "cup", labelFa: "لیوان", gramsPerUnit: 192 }],
};

const onion: SimulatorIngredient = {
  foodItemId: "food_onion_raw",
  nameFa: "پیاز",
  amountGrams: 120,
  recipeServings: 4,
  category: "vegetable",
  portions: [{ unit: "g", labelFa: "گرم", gramsPerUnit: 1 }],
};

const oil: SimulatorIngredient = {
  foodItemId: "food_olive_oil",
  nameFa: "روغن زیتون",
  amountGrams: 40,
  recipeServings: 4,
  category: "oil",
  portions: [{ unit: "tbsp", labelFa: "قاشق غذاخوری", gramsPerUnit: 13.5 }],
};

describe("the simulator's proposal", () => {
  it("proposes the dish's real ingredients", () => {
    const proposal = buildSimulatorProposal({
      dishNameFa: "عدسی",
      ingredients: [lentils, onion],
    });
    expect(proposal.source).toBe("simulator");
    expect(proposal.modelVersion).toBe(PHOTO_SIMULATOR_VERSION);
    expect(proposal.dishNameFa).toBe("عدسی");
    expect(proposal.components.map((c) => c.foodItemId)).toEqual([
      "food_lentils_raw",
      "food_onion_raw",
    ]);
  });

  it("never claims an exact weight — every line carries a range", () => {
    const proposal = buildSimulatorProposal({
      dishNameFa: "عدسی",
      ingredients: [lentils, onion],
    });
    for (const component of proposal.components) {
      expect(component.amountGramsMin).toBeLessThan(component.amountGramsMax);
      expect(component.amountGramsMin).toBeLessThanOrEqual(component.amountGrams);
      expect(component.amountGrams).toBeLessThanOrEqual(component.amountGramsMax);
    }
  });

  it("scales the estimate with the number of portions", () => {
    const one = buildSimulatorProposal({
      dishNameFa: "عدسی",
      ingredients: [lentils],
      portions: 1,
    });
    const two = buildSimulatorProposal({
      dishNameFa: "عدسی",
      ingredients: [lentils],
      portions: 2,
    });
    expect(one.components[0].amountGrams).toBe(65); // 250 g ÷ 4 servings, rounded to the scale
    expect(two.components[0].amountGrams).toBe(125);
  });

  it("never turns a hidden ingredient into a line — it asks instead", () => {
    const proposal = buildSimulatorProposal({
      dishNameFa: "عدسی",
      ingredients: [lentils, oil],
    });
    expect(proposal.components.map((c) => c.foodItemId)).not.toContain("food_olive_oil");
    const oilQuestion = proposal.questions.find((q) => q.kind === "oil");
    expect(oilQuestion).toBeDefined();
    expect(oilQuestion!.foodItemId).toBe("food_olive_oil");
    // The question admits the amount may be zero.
    expect(oilQuestion!.amountGramsMin).toBe(0);
  });

  it("always asks about the sauce, whatever the dish is", () => {
    const proposal = buildSimulatorProposal({
      dishNameFa: "عدسی",
      ingredients: [lentils],
    });
    const sauce = proposal.questions.find((q) => q.kind === "sauce");
    expect(sauce).toBeDefined();
    expect(sauce!.foodItemId).toBeNull();
  });

  it("says where the proposal came from and how sure it is", () => {
    const proposal = buildSimulatorProposal({
      dishNameFa: "عدسی",
      ingredients: [lentils],
    });
    expect(proposal.confidence).toBe(DISH_CONFIDENCE_KNOWN);
    expect(proposal.warnings.length).toBeGreaterThan(0);
    expect(proposal.warnings.join(" ")).toContain("مدل واقعی");
    // Every line needs the user's eyes before it is logged.
    expect(proposal.components.every((c) => c.needsReview)).toBe(true);
  });

  it("is less sure about a dish the user typed by hand", () => {
    const proposal = buildSimulatorProposal({
      dishNameFa: "چیزی که یادم نیست",
      ingredients: [lentils],
      freeText: true,
    });
    expect(proposal.confidence).toBe(DISH_CONFIDENCE_FREE_TEXT);
  });

  it("edits a line in the food's OWN unit, never a global one", () => {
    const proposal = buildSimulatorProposal({
      dishNameFa: "عدسی",
      ingredients: [lentils, oil],
    });
    const lentilLine = proposal.components[0];
    expect(lentilLine.unit).toBe("cup");
    // 62.5 g in a 192 g cup.
    expect(lentilLine.quantity).toBeCloseTo(62.5 / 192, 2);
  });

  it("falls back to grams when the food has no unit of its own", () => {
    const noUnit = buildSimulatorProposal({
      dishNameFa: "چیزی",
      ingredients: [{ ...onion, portions: [] }],
    });
    expect(noUnit.components[0].unit).toBe("g");
  });

  it("never proposes a portion count that makes no sense", () => {
    expect(isValidPortions(0)).toBe(false);
    expect(isValidPortions(-1)).toBe(false);
    expect(isValidPortions(9)).toBe(false);
    expect(isValidPortions(0.5)).toBe(true);
    expect(isValidPortions(1)).toBe(true);
  });
});

describe("the uncertainty ranges", () => {
  it("gives a visible component a quarter of slack either way", () => {
    const range = visibleRange(100);
    expect(range.min).toBe(75);
    expect(range.max).toBe(125);
  });

  it("gives a hidden ingredient a range that starts at zero", () => {
    const range = hiddenRange();
    expect(range.min).toBe(0);
    expect(range.max).toBe(15);
  });

  it("rounds to the shopper's scale", () => {
    expect(roundToStep(62.5)).toBe(65);
    expect(roundToStep(0)).toBe(0);
    expect(roundToStep(-3)).toBe(0);
  });

  it("knows which categories a photo cannot show", () => {
    expect(isHiddenCategory("oil")).toBe(true);
    expect(isHiddenCategory("dressing")).toBe(true);
    expect(isHiddenCategory("vegetable")).toBe(false);
    expect(isHiddenCategory(null)).toBe(false);
  });
});

describe("the unit picker", () => {
  it("prefers a real portion of that food", () => {
    expect(pickEditableUnit(oil.portions)).toEqual({
      unit: "tbsp",
      gramsPerUnit: 13.5,
    });
  });

  it("never picks grams as a portion", () => {
    const onlyGrams = pickEditableUnit([
      { unit: "g", labelFa: "گرم", gramsPerUnit: 1 },
      { unit: "kg", labelFa: "کیلوگرم", gramsPerUnit: 1000 },
    ]);
    expect(onlyGrams.unit).toBe("g");
    expect(onlyGrams.gramsPerUnit).toBeNull();
  });
});

describe("the user's corrections", () => {
  const validItem = {
    foodItemId: "food_lentils_raw",
    amountGrams: 60,
  };

  it("accepts a corrected list", () => {
    const result = validatePhotoCorrections({
      mealType: "lunch",
      portions: 1,
      items: [validItem],
    });
    expect(result.valid).toBe(true);
    expect(result.issues).toHaveLength(0);
  });

  it("refuses a list with no items", () => {
    const result = validatePhotoCorrections({ mealType: "lunch", items: [] });
    expect(result.valid).toBe(false);
    expect(result.issues.some((i) => i.path === "items")).toBe(true);
  });

  it("refuses a line without a food", () => {
    const result = validatePhotoCorrections({
      mealType: "lunch",
      items: [{ ...validItem, foodItemId: "" }],
    });
    expect(result.valid).toBe(false);
  });

  it("refuses a negative or zero amount", () => {
    const result = validatePhotoCorrections({
      mealType: "lunch",
      items: [{ ...validItem, amountGrams: 0 }],
    });
    expect(result.valid).toBe(false);
    expect(result.issues.some((i) => i.path.includes("amountGrams"))).toBe(true);
  });

  it("catches a typo of five kilos of one ingredient", () => {
    const result = validatePhotoCorrections({
      mealType: "lunch",
      items: [{ ...validItem, amountGrams: 5000 }],
    });
    expect(result.valid).toBe(false);
  });

  it("refuses a negative answer to a question", () => {
    const result = validatePhotoCorrections({
      mealType: "lunch",
      items: [validItem],
      answers: { oil: -5 },
    });
    expect(result.valid).toBe(false);
    expect(result.issues.some((i) => i.path.startsWith("answers"))).toBe(true);
  });

  it("refuses a meal with no type", () => {
    const result = validatePhotoCorrections({ items: [validItem] });
    expect(result.valid).toBe(false);
    expect(result.issues.some((i) => i.path === "mealType")).toBe(true);
  });

  it("takes the amount in grams only — a unit cannot contradict it", () => {
    // The correction is in grams because the proposal's range is in grams.
    // A client that sent a quantity in a unit of its own could make the
    // server multiply the numbers, so the correction has no unit field.
    const result = validatePhotoCorrections({
      mealType: "lunch",
      items: [{ foodItemId: "food_lentils_raw", amountGrams: 60 }],
    });
    expect(result.valid).toBe(true);
    expect(result.issues).toHaveLength(0);
  });
});

describe("the display helpers", () => {
  it("shows a range in grams under a kilogram", () => {
    expect(formatPhotoRange(50, 80)).toBe("۵۰ تا ۸۰ گرم");
  });

  it("shows a range in kilograms above a kilogram", () => {
    expect(formatPhotoRange(1000, 1500)).toBe("۱ تا ۱٫۵ کیلوگرم");
  });

  it("names the confidence in words, not as a fake precision", () => {
    expect(confidenceLabelFa(0.95)).toBe("اطمینان بالا");
    expect(confidenceLabelFa(0.7)).toBe("اطمینان متوسط");
    expect(confidenceLabelFa(0.5)).toBe("اطمینان کم");
    expect(confidenceLabelFa(0.1)).toBe("اطمینان خیلی کم");
  });

  it("names the source of the analysis", () => {
    expect(analysisSourceLabelFa("simulator")).toContain("شبیه‌ساز");
    expect(analysisSourceLabelFa("model")).toContain("مدل");
  });
});
