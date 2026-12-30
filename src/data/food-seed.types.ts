/**
 * Food seed v1 types (P1-T03, spec 5.3 table 4 — the "16 fields" per food).
 *
 * Every nutrient value is per 100 g (spec 5.3). Raw and cooked forms are
 * SEPARATE items (spec 5.3 warning: rice/pasta/legumes/meat change density).
 * Portions are per-food (spec 5.4): grams-per-unit comes from this food's own
 * definition, never a global constant.
 *
 * Verification labels (spec 5.3 "سطح اعتبار"):
 * - USDA-style single-ingredient staples -> "verified" / confidence "high"
 *   (standard reference values, pending Nutrition Editor review in P6).
 * - Iranian & mixed dishes -> "estimated" (recipe-dependent), confidence
 *   "medium" or "low" for highly variable items (sweets, fried snacks).
 * AI never invents these numbers; they live in the reference DB only.
 */
import type { PortionUnit } from "../lib/health-engine/units";

export type FoodCategory =
  | "grain"
  | "meat"
  | "dairy"
  | "legume"
  | "vegetable"
  | "fruit"
  | "nut"
  | "oil"
  | "drink"
  | "prepared"
  | "restaurant"
  | "iranian"
  | "packaged"
  | "supplement";

export type FoodSourceKey = "usda" | "internal_ir" | "openfoodfacts" | "user";
export type VerificationStatus = "verified" | "estimated" | "user_created";
export type NutrientConfidence = "high" | "medium" | "low";

/** All values PER 100 g. Core five are mandatory (spec table 4). */
export interface SeedNutrients {
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
  sugarG?: number;
  saturatedFatG?: number;
  sodiumMg?: number;
  potassiumMg?: number;
  calciumMg?: number;
  ironMg?: number;
  vitaminCMg?: number;
}

/** Compact builder: n(kcal, protein, carbs, fat, fiber, extras?) per 100 g. */
export function n(
  kcal: number,
  proteinG: number,
  carbsG: number,
  fatG: number,
  fiberG: number,
  extra: Omit<SeedNutrients, "kcal" | "proteinG" | "carbsG" | "fatG" | "fiberG"> = {},
): SeedNutrients {
  return { kcal, proteinG, carbsG, fatG, fiberG, ...extra };
}

/** [unit, labelFa, gramsPerUnit?, mlPerUnit?] — first entry is the default unit. */
export type PortionTuple = [PortionUnit, string, number?, number?];

export interface SeedPortion {
  unit: PortionUnit;
  labelFa: string;
  gramsPerUnit: number | null;
  mlPerUnit: number | null;
  isDefault: boolean;
}

export interface SeedFoodInput {
  /** Stable slug; the DB id becomes `food_<slug>` so re-seeding is idempotent. */
  slug: string;
  nameFa: string;
  nameEn: string;
  category: FoodCategory;
  /** raw | cooked | boiled | grilled | fried | baked | steamed | roasted | mixed | dried | canned | frozen | fresh | pressed | popped */
  preparationMethod: string;
  sourceKey: Exclude<FoodSourceKey, "user">;
  verificationStatus?: VerificationStatus;
  confidence?: NutrientConfidence;
  aliases?: string[];
  nutrients: SeedNutrients;
  portions: PortionTuple[];
  sourceRef?: string;
}

export interface SeedFood {
  id: string;
  slug: string;
  nameFa: string;
  nameEn: string;
  category: FoodCategory;
  preparationMethod: string;
  sourceKey: FoodSourceKey;
  verificationStatus: VerificationStatus;
  confidence: NutrientConfidence;
  aliases: string[];
  nutrients: SeedNutrients;
  portions: SeedPortion[];
  sourceRef: string | null;
}

export const FOOD_SEED_VERSION = "seed-v1 (2026-12)";

export function defineFood(input: SeedFoodInput): SeedFood {
  const verificationStatus = input.verificationStatus ?? "estimated";
  const aliases = Array.from(new Set([...(input.aliases ?? []), input.nameEn]));
  return {
    id: `food_${input.slug}`,
    slug: input.slug,
    nameFa: input.nameFa,
    nameEn: input.nameEn,
    category: input.category,
    preparationMethod: input.preparationMethod,
    sourceKey: input.sourceKey,
    verificationStatus,
    confidence: input.confidence ?? (verificationStatus === "verified" ? "high" : "medium"),
    aliases,
    nutrients: input.nutrients,
    portions: input.portions.map(([unit, labelFa, grams, ml], i) => ({
      unit,
      labelFa,
      gramsPerUnit: grams ?? null,
      mlPerUnit: ml ?? null,
      isDefault: i === 0,
    })),
    sourceRef: input.sourceRef ?? null,
  };
}
