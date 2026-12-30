import { describe, expect, it } from "vitest";
import {
  dayBoundsUtc,
  isMealType,
  MEAL_TYPE_LABELS_FA,
  MEAL_TYPES,
  todayInTimeZone,
  validateMealInput,
} from "./meal";

describe("meal types (P1-T05)", () => {
  it("accepts the five standard meals plus other", () => {
    for (const type of MEAL_TYPES) expect(isMealType(type)).toBe(true);
    expect(MEAL_TYPES).toHaveLength(6);
  });

  it("rejects unknown types", () => {
    expect(isMealType("snack")).toBe(false);
    expect(isMealType(undefined)).toBe(false);
    expect(isMealType(12)).toBe(false);
  });

  it("has a Persian label for every type", () => {
    for (const type of MEAL_TYPES) {
      expect(MEAL_TYPE_LABELS_FA[type]).toBeTruthy();
      expect(MEAL_TYPE_LABELS_FA[type]).not.toBe(type);
    }
  });
});

describe("validateMealInput", () => {
  const validItem = {
    foodItemId: "food_chelo_white",
    quantity: 1,
    unit: "cup",
    amountGrams: 160,
  };

  it("accepts a valid meal", () => {
    const r = validateMealInput({
      mealType: "lunch",
      loggedAt: "2026-12-27T12:00:00.000Z",
      items: [validItem],
    });
    expect(r.valid).toBe(true);
    expect(r.issues).toHaveLength(0);
    expect(r.meal?.mealType).toBe("lunch");
    expect(r.meal?.items[0].amountGrams).toBe(160);
    expect(r.meal?.source).toBe("manual");
  });

  it("requires a meal type", () => {
    const r = validateMealInput({ items: [validItem] } as never);
    expect(r.valid).toBe(false);
    expect(r.issues.some((i) => i.path === "mealType")).toBe(true);
  });

  it("requires at least one item", () => {
    const r = validateMealInput({ mealType: "lunch", items: [] });
    expect(r.valid).toBe(false);
    expect(r.issues.some((i) => i.path === "items")).toBe(true);
  });

  it("requires either a reference food or a free-text name", () => {
    const r = validateMealInput({ mealType: "lunch", items: [{ quantity: 1, unit: "g", amountGrams: 100 }] });
    expect(r.valid).toBe(false);
    expect(r.issues.some((i) => i.path === "items[0]")).toBe(true);
  });

  it("rejects mixing a reference food with a free-text name", () => {
    const r = validateMealInput({
      mealType: "lunch",
      items: [{ ...validItem, customNameFa: "غذای من" }],
    });
    expect(r.valid).toBe(false);
  });

  it("rejects a non-positive quantity", () => {
    const r = validateMealInput({
      mealType: "lunch",
      items: [{ ...validItem, quantity: 0 }],
    });
    expect(r.valid).toBe(false);
    expect(r.issues.some((i) => i.path === "items[0].quantity")).toBe(true);
  });

  it("rejects a non-positive gram amount on a free-text item", () => {
    const r = validateMealInput({
      mealType: "lunch",
      items: [{ customNameFa: "غذای من", quantity: 1, unit: "g", amountGrams: -5 }],
    });
    expect(r.valid).toBe(false);
    expect(r.issues.some((i) => i.path === "items[0].amountGrams")).toBe(true);
  });

  it("does not require amountGrams for a reference food (the server recomputes it)", () => {
    const r = validateMealInput({
      mealType: "lunch",
      items: [{ foodItemId: "food_chelo_white", quantity: 2, unit: "cup" }],
    });
    expect(r.valid).toBe(true);
    expect(r.meal?.items[0].amountGrams).toBe(0);
  });

  it("requires a gram amount for a free-text item", () => {
    const r = validateMealInput({
      mealType: "lunch",
      items: [{ customNameFa: "غذای من", quantity: 1, unit: "g" }],
    });
    expect(r.valid).toBe(false);
    expect(r.issues.some((i) => i.path === "items[0].amountGrams")).toBe(true);
  });

  it("rejects an invalid timestamp", () => {
    const r = validateMealInput({
      mealType: "lunch",
      loggedAt: "not-a-date",
      items: [validItem],
    });
    expect(r.valid).toBe(false);
    expect(r.issues.some((i) => i.path === "loggedAt")).toBe(true);
  });

  it("defaults quantity to 1 and unit to grams", () => {
    const r = validateMealInput({
      mealType: "dinner",
      items: [{ foodItemId: "food_chelo_white", amountGrams: 200 }],
    });
    expect(r.valid).toBe(true);
    expect(r.meal?.items[0].quantity).toBe(1);
    expect(r.meal?.items[0].unit).toBe("g");
  });
});

describe("day bounds in the user's timezone", () => {
  it("maps a Tehran day to the right UTC window", () => {
    const { start, end } = dayBoundsUtc("2026-12-27", "Asia/Tehran");
    expect(start.toISOString()).toBe("2026-12-26T20:30:00.000Z"); // 00:00 Tehran = 20:30 UTC
    expect(end.toISOString()).toBe("2026-12-27T20:30:00.000Z");
    expect(end.getTime() - start.getTime()).toBe(24 * 3600 * 1000);
  });

  it("shifts the window for a different timezone", () => {
    const { start } = dayBoundsUtc("2026-12-27", "UTC");
    expect(start.toISOString()).toBe("2026-12-27T00:00:00.000Z");
  });

  it("rejects a malformed date", () => {
    expect(() => dayBoundsUtc("27-12-2026")).toThrow(RangeError);
  });

  it("returns today in Tehran as YYYY-MM-DD", () => {
    const value = todayInTimeZone("Asia/Tehran", new Date("2026-12-26T20:45:00.000Z"));
    expect(value).toBe("2026-12-27");
  });
});
