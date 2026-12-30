/**
 * Health-engine domain types (spec section 4).
 * Pure types only — no I/O, no UI, no AI. Everything here is unit-testable.
 */

/** Sex value used inside formulas (spec 4.1: "جنسیت مورد استفاده در فرمول محاسباتی"). */
export type SexForFormula = "male" | "female";

export type ActivityLevel =
  | "sedentary" // کم‌تحرک 1.20
  | "light" // فعالیت سبک 1.375
  | "moderate" // متوسط 1.55
  | "active" // زیاد 1.725
  | "very_active"; // بسیار زیاد 1.90

export type GoalType =
  | "lose" // کاهش وزن
  | "maintain" // حفظ وزن
  | "gain" // افزایش وزن
  | "muscle"; // عضله‌سازی

export interface BodyProfileInput {
  sex: SexForFormula;
  ageYears: number;
  heightCm: number;
  weightKg: number;
}

export interface WaistHipInput {
  waistCm: number;
  hipCm?: number;
}

export interface NutrientSet {
  /** kcal per amount basis (per 100g unless stated otherwise) */
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
}
