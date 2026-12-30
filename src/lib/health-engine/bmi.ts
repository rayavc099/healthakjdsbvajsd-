import type { WaistHipInput } from "./types";

/**
 * BMI and body ratios (spec 4.2).
 * BMI is a screening tool, NOT a diagnosis and NOT a body-fat measure.
 * Adult categories only; under 18 returns category=null (age-specific charts needed).
 */
export type BmiCategory = "underweight" | "normal" | "overweight" | "obese";

export interface BmiResult {
  bmi: number;
  category: BmiCategory | null;
  isAdultApplicable: boolean;
  note: string;
}

const NOTE_ADULT =
  "BMI ابزار غربالگری است، نه تشخیص چربی بدن یا تشخیص پزشکی؛ باید کنار روند وزن و دور کمر دیده شود.";
const NOTE_MINOR =
  "برای کودکان و نوجوانان باید از نمودارهای متناسب با سن و جنس استفاده شود؛ دسته‌بندی بزرگسالان اعمال نشد.";

export function calculateBmi(weightKg: number, heightCm: number, ageYears?: number): BmiResult {
  assertPositive(weightKg, "weightKg");
  assertPositive(heightCm, "heightCm");
  const heightM = heightCm / 100;
  const bmi = weightKg / (heightM * heightM);
  const isAdultApplicable = ageYears === undefined || ageYears >= 18;
  return {
    bmi,
    category: isAdultApplicable ? adultCategory(bmi) : null,
    isAdultApplicable,
    note: isAdultApplicable ? NOTE_ADULT : NOTE_MINOR,
  };
}

function adultCategory(bmi: number): BmiCategory {
  if (bmi < 18.5) return "underweight";
  if (bmi < 25) return "normal";
  if (bmi < 30) return "overweight";
  return "obese";
}

/** Waist-to-height ratio (spec 4.8). Values >= 0.5 are commonly flagged for review. */
export function waistToHeightRatio(waistCm: number, heightCm: number): number {
  assertPositive(waistCm, "waistCm");
  assertPositive(heightCm, "heightCm");
  return waistCm / heightCm;
}

export function waistToHipRatio({ waistCm, hipCm }: WaistHipInput): number {
  assertPositive(waistCm, "waistCm");
  assertPositive(hipCm ?? 0, "hipCm");
  return waistCm / (hipCm as number);
}

export function assertPositive(value: number, field: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${field} must be a positive finite number, got ${value}`);
  }
}
