import type { NutrientSet } from "./types";
import { assertPositive } from "./bmi";

/**
 * Food unit conversion (spec 5.4).
 * Each food defines its own portion equivalents (stored in food_portions):
 * e.g. cooked rice: 1 cup = 158 g — density differs per food, never a global constant.
 * "palm" (کف دست) is content-defined by the nutrition editor per food; the engine
 * only converts when the food's portion definition provides grams for that unit.
 */
export type PortionUnit =
  | "g"
  | "kg"
  | "ml"
  | "cup" // لیوان
  | "tbsp" // قاشق غذاخوری
  | "tsp" // قاشق چای‌خوری
  | "piece" // عدد
  | "slice" // برش
  | "palm" // کف دست
  | "scoop" // پیمانه
  | "serving"; // پرس / وعده

/** Grams per one unit of this specific food. Missing entry = unit not supported for this food. */
export type PortionGrams = Partial<Record<Exclude<PortionUnit, "g" | "kg">, number>>;

export function toGrams(amount: number, unit: PortionUnit, portions: PortionGrams): number {
  assertPositive(amount, "amount");
  if (unit === "g") return amount;
  if (unit === "kg") return amount * 1000;
  const perUnit = portions[unit];
  if (perUnit === undefined) {
    throw new RangeError(`unit "${unit}" is not defined for this food (no grams-per-unit)`);
  }
  assertPositive(perUnit, `portions.${unit}`);
  return amount * perUnit;
}

export function fromGrams(grams: number, unit: PortionUnit, portions: PortionGrams): number {
  assertPositive(grams, "grams");
  if (unit === "g") return grams;
  if (unit === "kg") return grams / 1000;
  const perUnit = portions[unit];
  if (perUnit === undefined) {
    throw new RangeError(`unit "${unit}" is not defined for this food (no grams-per-unit)`);
  }
  assertPositive(perUnit, `portions.${unit}`);
  return grams / perUnit;
}

export function convertAmount(
  amount: number,
  fromUnit: PortionUnit,
  toUnit: PortionUnit,
  portions: PortionGrams,
): number {
  return fromGrams(toGrams(amount, fromUnit, portions), toUnit, portions);
}

/** Scale nutrients given per 100 g to an arbitrary gram amount. */
export function scaleNutrients(per100g: NutrientSet, grams: number): NutrientSet {
  assertPositive(grams, "grams");
  const f = grams / 100;
  return {
    kcal: per100g.kcal * f,
    proteinG: per100g.proteinG * f,
    carbsG: per100g.carbsG * f,
    fatG: per100g.fatG * f,
    fiberG: per100g.fiberG * f,
  };
}
