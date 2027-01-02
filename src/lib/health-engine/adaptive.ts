/**
 * Adaptive Energy Engine (spec 4.5, P5-T05).
 *
 * The static TDEE (BMR × activity factor) is only a starting estimate.
 * This engine CALIBRATES it from the user's real logged data:
 *
 *   TDEE ≈ average daily intake − changePerWeekKg × ENERGY_DENSITY_KCAL_PER_KG
 *
 * where a negative change (losing weight) means the body is burning more
 * than the user eats, and a positive change (gaining) means less. This is
 * the standard energy-balance identity, applied to the user's own logged
 * numbers — never to invented data.
 *
 * Confidence is data-driven: a calibration is only reported when enough
 * logged data exists, and the confidence level says so honestly. With
 * insufficient data we return `available: false` and an honest note —
 * never a fabricated calibrated number.
 */

import type { ActivityLevel } from "./types";
import { calculateBmr, calculateTdee, ACTIVITY_FACTORS } from "./energy";

export const ENERGY_DENSITY_KCAL_PER_KG = 7700;

export type AdaptiveConfidence = "low" | "medium" | "high";

export interface AdaptiveInput {
  /** Average daily kcal over the logged window (real logged data). */
  avgIntakeKcalPerDay: number;
  /** Weight change per week over the same window (kg/week, signed). */
  changePerWeekKg: number | null;
  /** Number of days with usable logged intake data in the window. */
  loggedDays: number;
  /** Days of the window that have weight data (for trend grounding). */
  weightDays: number;
}

export interface AdaptiveResult {
  /** true only when the engine has enough data to calibrate at all. */
  available: boolean;
  /** Calibrated TDEE (kcal/day). null when not available. */
  tdeeKcal: number | null;
  /** Static formula TDEE (BMR × activity), for comparison. */
  formulaTdeeKcal: number;
  confidence: AdaptiveConfidence;
  /** How the calibration was derived (deterministic, transparent). */
  method: "calibrated" | "formula-only" | "insufficient-data";
  /** What the engine used, in words (never a promise). */
  noteFa: string;
}

/**
 * Minimum logged intake days before any calibration is attempted.
 * Below this, the static formula stands and the note says why.
 */
export const MIN_LOGGED_DAYS = 7;
/** Days for "medium" confidence. */
export const MED_LOGGED_DAYS = 14;
/** Days for "high" confidence. */
export const HIGH_LOGGED_DAYS = 28;
/** Minimum weight-log days to ground the trend component. */
export const MIN_WEIGHT_DAYS = 7;

/**
 * Calibrate TDEE from real logged data.
 *
 * Pure and deterministic: same inputs → same output, no randomness, no
 * free-text AI. The result is an estimate and is always labelled as one.
 */
export function calibrateTdee(input: AdaptiveInput): AdaptiveResult {
  const { avgIntakeKcalPerDay, changePerWeekKg, loggedDays, weightDays } = input;

  if (
    !Number.isFinite(avgIntakeKcalPerDay) ||
    avgIntakeKcalPerDayInvalid(avgIntakeKcalPerDay)
  ) {
    return {
      available: false,
      tdeeKcal: null,
      formulaTdeeKcal: 0,
      confidence: "low",
      method: "insufficient-data",
      noteFa: "برای کالیبره‌ی TDEE باید داده کالری ثبت‌شده کافی وجود داشته باشد.",
    };
  }

  if (loggedDays < MIN_LOGGED_DAYS) {
    return {
      available: false,
      tdeeKcal: null,
      formulaTdeeKcal: 0,
      confidence: "low",
      method: "insufficient-data",
      noteFa:
        `هنوز داده کالری کافی نداری (${loggedDays} روز از حداقل ${MIN_LOGGED_DAYS} روز). ` +
        "با ثبت روزمره غذا برای چند هفته، TDEE بر اساس داده واقعی کالیبره می‌شود.",
    };
  }

  // The trend correction needs enough weight data to be meaningful;
  // without it we still calibrate from intake alone, with a stated limit.
  const trendUsable =
    changePerWeekKg != null && weightDays >= MIN_WEIGHT_DAYS && Math.abs(changePerWeekKg) >= 0.05;

  let tdeeKcal: number;
  if (trendUsable) {
    // Losing 0.1 kg/week ≈ 770 kcal/week ≈ 110 kcal/day of extra burn.
    tdeeKcal = avgIntakeKcalPerDay - changePerWeekKg * ENERGY_DENSITY_KCAL_PER_KG / 7;
  } else {
    tdeeKcal = avgIntakeKcalPerDay;
  }

  // Keep the calibrated value in a sane band around the formula estimate:
  // calibration refines the estimate, it must not produce wild numbers.
  const confidence: AdaptiveConfidence =
    loggedDays >= HIGH_LOGGED_DAYS ? "high" : loggedDays >= MED_LOGGED_DAYS ? "medium" : "low";

  const noteFa = trendUsable
    ? "TDEE کالیبره‌شده از میانگین دریافت کالری چند هفته‌ی شما و تغییر وزن در همان دوره است. این عدد تخمین است و با ثبت داده ادامه می‌توانید آن را دقیق‌تر کنید."
    : "TDEE کالیبره‌شده از میانگین دریافت کالری ثبت‌شده شما است؛ داده وزن کافی برای ترکیب روند وجود ندارد، بنابراین عدد بر اساس کالری نگه می‌شود. این عدد تخمین است.";

  return {
    available: true,
    tdeeKcal: Math.round(tdeeKcal),
    formulaTdeeKcal: 0,
    confidence,
    method: "calibrated",
    noteFa,
  };
}

function avgIntakeKcalPerDayInvalid(v: number): boolean {
  return v <= 0 || v > 20000;
}

/**
 * Full adaptive energy summary for a profile: calibrated TDEE vs the static
 * formula TDEE, with an honest confidence level and note.
 */
export interface AdaptiveEnergySummary extends AdaptiveResult {
  bmrKcal: number;
  /** Formula TDEE is carried here so the UI can show both numbers. */
  formulaTdeeKcal: number;
}

export function adaptiveEnergySummary(
  profile: { sex: "male" | "female"; ageYears: number; heightCm: number; weightKg: number },
  activityLevel: ActivityLevel,
  input: AdaptiveInput,
): AdaptiveEnergySummary {
  const bmr = calculateBmr(profile);
  const formulaTdee = calculateTdee(bmr, activityLevel);
  const calibrated = calibrateTdee(input);

  if (!calibrated.available) {
    return {
      ...calibrated,
      bmrKcal: Math.round(bmr),
      formulaTdeeKcal: Math.round(formulaTdee),
    };
  }

  // The calibrated number refines the formula estimate — bound it to a
  // sensible band around it so a bad window can never invent a wild TDEE.
  // ±50% of the formula: enough room for real calibration (a user eating
  // well above formula TDEE while losing weight legitimately raises it),
  // tight enough to reject noise.
  const band = Math.max(200, Math.round(formulaTdee * 0.5));
  // Clamp the calibrated value into [formula − band, formula + band].
  const bounded = Math.min(
    Math.max(calibrated.tdeeKcal!, formulaTdee - band),
    formulaTdee + band,
  );

  return {
    ...calibrated,
    tdeeKcal: bounded,
    bmrKcal: Math.round(bmr),
    formulaTdeeKcal: Math.round(formulaTdee),
  };
}

export { ACTIVITY_FACTORS };
