/**
 * P2-T04 — the smart shopping list (pure domain).
 *
 * The merging and the subtraction are checked against hand sums, because
 * the whole point of the list is that the user buys each thing ONCE.
 */
import { describe, expect, it } from "vitest";
import {
  buildShoppingLines,
  formatShoppingAmount,
  groupByCategory,
  summarizeShoppingList,
  toShoppingCategory,
  SHOPPING_CATEGORY_ORDER,
} from "./shopping-list";

const lentil = {
  foodItemId: "food_lentil",
  nameFa: "عدس",
  amountGrams: 250,
  category: "legume",
};
const onion = {
  foodItemId: "food_onion",
  nameFa: "پیاز",
  amountGrams: 120,
  category: "vegetable",
};
const oil = {
  foodItemId: "food_oil",
  nameFa: "روغن زیتون",
  amountGrams: 40,
  category: "oil",
};

describe("merging the plan's ingredients", () => {
  it("makes ONE line for a food that several recipes use", () => {
    const lines = buildShoppingLines([
      lentil,
      { ...lentil, amountGrams: 100 },
      onion,
    ]);
    expect(lines).toHaveLength(2);
    const lentilLine = lines.find((l) => l.foodItemId === "food_lentil");
    expect(lentilLine?.requiredGrams).toBe(350);
  });

  it("ignores an ingredient with no grams", () => {
    const lines = buildShoppingLines([lentil, { ...onion, amountGrams: 0 }]);
    expect(lines.map((l) => l.foodItemId)).toEqual(["food_lentil"]);
  });

  it("sorts by the shopping order of the categories", () => {
    const lines = buildShoppingLines([oil, lentil, onion]);
    expect(lines.map((l) => l.category)).toEqual(["vegetable", "legume", "oil"]);
    // The category order is the walking order of a shop.
    const vegetable = SHOPPING_CATEGORY_ORDER.indexOf("vegetable");
    const legume = SHOPPING_CATEGORY_ORDER.indexOf("legume");
    const oilIndex = SHOPPING_CATEGORY_ORDER.indexOf("oil");
    expect(vegetable).toBeLessThan(legume);
    expect(legume).toBeLessThan(oilIndex);
  });

  it("sorts the lines of one category by their Persian name", () => {
    const lines = buildShoppingLines([
      { foodItemId: "b", nameFa: "سیب", amountGrams: 10, category: "fruit" },
      { foodItemId: "a", nameFa: "آبگوشت", amountGrams: 10, category: "fruit" },
    ]);
    expect(lines.map((l) => l.nameFa)).toEqual(["آبگوشت", "سیب"]);
  });
});

describe("subtracting the declared pantry", () => {
  it("subtracts what the user has at home", () => {
    const lines = buildShoppingLines([lentil, onion], {
      pantry: { food_lentil: 100 },
    });
    const lentilLine = lines.find((l) => l.foodItemId === "food_lentil");
    expect(lentilLine?.pantryGrams).toBe(100);
    expect(lentilLine?.toBuyGrams).toBe(150);
    expect(lentilLine?.coveredByPantry).toBe(false);
  });

  it("keeps a line the pantry already covers, and says so", () => {
    const lines = buildShoppingLines([lentil], { pantry: { food_lentil: 400 } });
    expect(lines).toHaveLength(1);
    expect(lines[0].toBuyGrams).toBe(0);
    expect(lines[0].coveredByPantry).toBe(true);
  });

  it("never subtracts into a negative amount", () => {
    const lines = buildShoppingLines([lentil], { pantry: { food_lentil: 9999 } });
    expect(lines[0].toBuyGrams).toBe(0);
  });

  it("leaves the foods the pantry does not mention alone", () => {
    const lines = buildShoppingLines([lentil, onion], { pantry: { food_oil: 40 } });
    expect(lines.find((l) => l.foodItemId === "food_onion")?.pantryGrams).toBe(0);
  });
});

describe("the check-off", () => {
  it("marks a ticked line", () => {
    const lines = buildShoppingLines([lentil, onion], { checked: ["food_lentil"] });
    expect(lines.find((l) => l.foodItemId === "food_lentil")?.checked).toBe(true);
    expect(lines.find((l) => l.foodItemId === "food_onion")?.checked).toBe(false);
  });
});

describe("grouping by category", () => {
  it("groups the lines and names the categories in Persian", () => {
    const lines = buildShoppingLines([oil, lentil, onion]);
    const groups = groupByCategory(lines);
    expect(groups.map((g) => g.category)).toEqual(["vegetable", "legume", "oil"]);
    expect(groups[0].categoryFa).toBe("سبزیجات");
    expect(groups[0].lines).toHaveLength(1);
  });

  it("counts what is still to buy and what is ticked in each category", () => {
    const lines = buildShoppingLines([oil, lentil, onion], {
      checked: ["food_onion"],
      pantry: { food_lentil: 250 },
    });
    const groups = groupByCategory(lines);
    const vegetable = groups.find((g) => g.category === "vegetable");
    expect(vegetable?.checkedCount).toBe(1);
    expect(vegetable?.toBuyCount).toBe(0);

    const legume = groups.find((g) => g.category === "legume");
    expect(legume?.toBuyCount).toBe(0);
    expect(legume?.toBuyGrams).toBe(0);
  });
});

describe("the summary", () => {
  it("counts the lines, the ticks and the pantry", () => {
    const lines = buildShoppingLines([oil, lentil, onion], {
      checked: ["food_onion"],
      pantry: { food_lentil: 250 },
    });
    const summary = summarizeShoppingList(lines);
    expect(summary.totalLines).toBe(3);
    expect(summary.checkedCount).toBe(1);
    expect(summary.coveredByPantryCount).toBe(1);
    expect(summary.toBuyCount).toBe(1);
    expect(summary.toBuyGrams).toBe(40);
    expect(summary.categoryCount).toBe(3);
  });

  it("is empty for an empty list", () => {
    const summary = summarizeShoppingList([]);
    expect(summary.totalLines).toBe(0);
    expect(summary.toBuyGrams).toBe(0);
  });
});

describe("the categories", () => {
  it("maps a known category onto itself", () => {
    expect(toShoppingCategory("vegetable")).toBe("vegetable");
    expect(toShoppingCategory("dairy")).toBe("dairy");
  });

  it("maps the names the food database uses", () => {
    expect(toShoppingCategory("seafood")).toBe("fish");
    expect(toShoppingCategory("beverage")).toBe("drink");
    expect(toShoppingCategory("restaurant")).toBe("prepared");
  });

  it("falls back to «سایر» for an unknown category", () => {
    expect(toShoppingCategory("something-else")).toBe("other");
    expect(toShoppingCategory(null)).toBe("other");
    expect(toShoppingCategory(undefined)).toBe("other");
  });
});

describe("formatShoppingAmount", () => {
  it("shows grams under a kilogram", () => {
    expect(formatShoppingAmount(250)).toBe("۲۵۰ گرم");
    expect(formatShoppingAmount(999)).toBe("۹۹۹ گرم");
  });

  it("shows kilograms above a kilogram", () => {
    expect(formatShoppingAmount(1500)).toBe("۱٫۵ کیلوگرم");
    expect(formatShoppingAmount(2000)).toBe("۲ کیلوگرم");
  });

  it("shows zero without a decimal", () => {
    expect(formatShoppingAmount(0)).toBe("۰ گرم");
  });
});
