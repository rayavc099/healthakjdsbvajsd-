/**
 * P2-T06 — the barcode domain («بارکد»).
 *
 * The flow the product promises:
 *
 *   scan the barcode (or type it) → find the product → read its nutrition
 *   label and its allergens → log it as a meal.
 *
 * The rules this module owns:
 *
 *   - A barcode is a NUMBER, not a string the user typed. Digits only, with
 *     a valid check digit; anything else is refused before it reaches the
 *     database.
 *   - A barcode that is not in our database is NOT a product. The app says
 *     so plainly and offers the manual path — it never guesses a product
 *     from a number it does not know.
 *   - The nutrition label shows the numbers PER 100 g AND per the food's own
 *     unit, because a label is read both ways and the two must agree.
 *   - The allergens are the LABEL's own list. The app warns when one of them
 *     is one of the user's declared allergies — and it never claims a
 *     product is safe when the label declared nothing.
 */
import { ALLERGENS_FA, normalizeAllergens, type Allergen } from "./allergens";

/** The barcode formats a shop scan can produce. */
export const BARCODE_LENGTHS = [8, 12, 13, 14] as const;

/**
 * Clean a barcode the user typed or a scanner produced.
 *
 * Scanners often emit spaces or dashes between the digits («۵ ۴۴۹ ۰۰۰…»),
 * and Persian digits are the same digits. Everything that is not a digit is
 * dropped — but the digits must be Persian or Latin, never something else.
 */
export function normalizeBarcode(raw: string): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/\D/g, "");
}

/**
 * The check digit of a GTIN (EAN/UPC) — the last digit, computed from the
 * rest. Every retail barcode carries one; a code without a correct one is
 * a typo, not a product.
 */
export function gtinCheckDigit(digitsWithoutCheck: string): number {
  if (!/^\d+$/.test(digitsWithoutCheck)) {
    throw new RangeError("a barcode's check digit is computed from digits only");
  }
  // The digits are weighted 3,1,3,1… from the rightmost of the body.
  let sum = 0;
  for (let i = 0; i < digitsWithoutCheck.length; i += 1) {
    const digit = digitsWithoutCheck.charCodeAt(digitsWithoutCheck.length - 1 - i) - 48;
    sum += digit * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

/**
 * Is this a well-formed barcode?
 *
 * The length must be one of the retail formats and the check digit must be
 * right. A number that passes this test is a *possible* barcode — it says
 * nothing about whether we know the product behind it.
 */
export function isValidBarcode(raw: string): boolean {
  const digits = normalizeBarcode(raw);
  if (!BARCODE_LENGTHS.includes(digits.length as (typeof BARCODE_LENGTHS)[number])) return false;
  const body = digits.slice(0, -1);
  const check = digits.charCodeAt(digits.length - 1) - 48;
  return gtinCheckDigit(body) === check;
}

/** Why a barcode was refused — the UI says it in Persian. */
export type BarcodeProblem = "empty" | "format" | "check-digit";

export interface BarcodeValidation {
  valid: boolean;
  /** The digits, cleaned up. */
  digits: string;
  problem?: BarcodeProblem;
  messageFa?: string;
}

/**
 * Validate a barcode the user typed.
 *
 * The messages are in Persian because the user reads them; the reasons are
 * precise so the UI can also decide whether to offer the manual path.
 */
export function validateBarcode(raw: string): BarcodeValidation {
  const digits = normalizeBarcode(raw);
  if (!digits) {
    return {
      valid: false,
      digits,
      problem: "empty",
      messageFa: "بارکد را وارد کنید یا جلوی دوربین بگیرید.",
    };
  }
  if (!BARCODE_LENGTHS.includes(digits.length as (typeof BARCODE_LENGTHS)[number])) {
    return {
      valid: false,
      digits,
      problem: "format",
      messageFa: "بارکد باید ۸ یا ۱۲ تا ۱۴ رقم باشد.",
    };
  }
  if (!isValidBarcode(digits)) {
    return {
      valid: false,
      digits,
      problem: "check-digit",
      messageFa: "رقم کنترلی بارکد درست نیست — بارکد را دوباره بررسی کنید.",
    };
  }
  return { valid: true, digits };
}

/* ------------------------------------------------------- the label */

/** One line of the nutrition label. */
export interface LabelLine {
  /** The line's Persian name — «انرژی», «پروتئین», … */
  nameFa: string;
  /** The amount, in the label's own unit (kcal, g, mg). */
  amount: number;
  unit: string;
}

/** The nutrients the label shows, per 100 g and per the food's own unit. */
export interface NutritionLabel {
  /** The basis the numbers below are for: always «در ۱۰۰ گرم». */
  per100g: LabelLine[];
  /** The same nutrients for ONE unit of this food (a glass, a bar, …). */
  perUnit: LabelLine[];
  /** The unit the `perUnit` numbers are for. */
  unit: string;
  /** The unit's Persian name, and how many grams it is. */
  unitLabelFa: string;
  unitGrams: number;
}

/** The nutrients the label reads, in the order they appear on a pack. */
export const LABEL_NUTRIENTS = [
  { key: "energy_kcal", nameFa: "انرژی", unit: "kcal" },
  { key: "protein_g", nameFa: "پروتئین", unit: "گرم" },
  { key: "carbs_g", nameFa: "کربوهیدرات", unit: "گرم" },
  { key: "sugars_g", nameFa: "قند", unit: "گرم" },
  { key: "fat_g", nameFa: "چربی", unit: "گرم" },
  { key: "saturated_fat_g", nameFa: "چربی اشباع", unit: "گرم" },
  { key: "fiber_g", nameFa: "فیبر", unit: "گرم" },
  { key: "sodium_mg", nameFa: "نمک (سدیم)", unit: "میلی‌گرم" },
] as const;

/**
 * The label's lines for one amount of a food.
 *
 * `grams` is the amount the numbers are for; the same per-100 g rows are
 * scaled by it, so the per-100 g block and the per-unit block can never
 * disagree.
 */
export function buildNutritionLabel(input: {
  /** The food's nutrients per 100 g. */
  per100g: Record<string, number>;
  /** The amount the second block is for, in grams. */
  grams: number;
  /** The unit that amount is one of. */
  unit: string;
  unitLabelFa: string;
}): NutritionLabel {
  const scale = input.grams / 100;

  const linesFor = (factor: number): LabelLine[] =>
    LABEL_NUTRIENTS.map((nutrient) => {
      const per100 = input.per100g[nutrient.key] ?? 0;
      const raw = per100 * factor;
      return {
        nameFa: nutrient.nameFa,
        amount: Math.round(raw * 10) / 10,
        unit: nutrient.unit,
      };
    });

  return {
    per100g: linesFor(1),
    perUnit: linesFor(scale),
    unit: input.unit,
    unitLabelFa: input.unitLabelFa,
    unitGrams: input.grams,
  };
}

/* --------------------------------------------------- the allergens */

/**
 * The product's own allergen list, in the vocabulary's order.
 *
 * Anything unknown is dropped: the app must never claim an allergen it
 * cannot name.
 */
export function productAllergens(declared: readonly string[]): Allergen[] {
  return normalizeAllergens(declared);
}

/** The Persian names of the product's allergens, for the label. */
export function productAllergenLabelsFa(declared: readonly string[]): string[] {
  return productAllergens(declared).map((a) => ALLERGENS_FA[a]);
}

/**
 * The allergens the product conflicts with, given the user's own list.
 *
 * The product's label is the source of truth; this only intersects it with
 * the user's allergies.
 */
export function productAllergenConflicts(
  declared: readonly string[],
  userAllergens: readonly string[],
): Allergen[] {
  const user = new Set(userAllergens);
  return productAllergens(declared).filter((a) => user.has(a));
}

/**
 * The warning about a product's allergens — always Persian.
 *
 * When the label declared NOTHING, the app says so plainly and does NOT
 * claim the product is safe: a missing declaration is missing information,
 * not a safety certificate.
 */
export function allergenWarningFa(input: {
  declared: readonly string[];
  conflicts: readonly Allergen[];
}): string {
  const declared = productAllergens(input.declared);
  if (declared.length === 0) {
    return "روی برچسب این محصول مادهٔ حساسیت‌زا اعلام نشده است — این به معنی بی‌خطر بودن آن نیست.";
  }
  const names = declared.map((a) => ALLERGENS_FA[a]).join("، ");
  if (input.conflicts.length === 0) {
    return `مواد حساسیت‌زای اعلام‌شده روی برچسب: ${names}.`;
  }
  const conflictNames = input.conflicts.map((a) => ALLERGENS_FA[a]).join("، ");
  return `هشدار: این محصول حاوی ${conflictNames} است که در حساسیت‌های ثبت‌شدهٔ شماست. (مواد اعلام‌شده: ${names})`;
}
