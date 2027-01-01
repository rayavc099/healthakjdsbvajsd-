/**
 * P2-T05 — the photo-logging domain (spec 6.1 «ثبت با تصویر»).
 *
 * The flow the product promises:
 *
 *   photo → a list of components with an amount and a CONFIDENCE RANGE →
 *   the user corrects the oil / sauce / amounts → the numbers are computed
 *   from the reference database → the meal is logged.
 *
 * The rules this module owns — and the safety rules that go with them:
 *
 *   - A photo NEVER yields an exact weight. Every component carries a range
 *     (`amountGramsMin … amountGramsMax`), because a picture cannot weigh
 *     the plate (spec: «ادعای وزن دقیق از عکس ممنوع»).
 *   - A photo NEVER reveals a hidden ingredient. Oil, sauce and the like are
 *     QUESTIONS for the user, not lines the app silently adds
 *     («AI از روی عکس ادعای وزن دقیق و مواد پنهان/روغن نمی‌کند»).
 *   - The analysis always says where it came from and how sure it is
 *     («نمایش منبع و میزان اطمینان در تحلیل مهم لازم»).
 *   - Nothing is logged until the user confirms: the proposal is a proposal.
 *
 * Until P4 there is no vision model behind this, so the analyzer is a
 * DETERMINISTIC SIMULATOR: the user picks the dish (quick manual
 * selection) and the simulator proposes that dish's real ingredients with
 * their ranges. The numbers still come from the reference foods.
 */

import { isHiddenCategory as isHiddenFoodCategory } from "./food-category";

/** Where a proposal came from — the UI always shows this. */
export type PhotoAnalysisSource = "simulator" | "model";

/** The simulator's version — a proposal always names its rule set. */
export const PHOTO_SIMULATOR_VERSION = "deterministic-rules-v1";

/**
 * How far a VISIBLE component's amount may be off, as a fraction of the
 * estimate. A picture shows the food but cannot weigh it.
 */
export const VISIBLE_UNCERTAINTY = 0.25;

/**
 * The upper bound of a HIDDEN ingredient (oil, sauce) for one portion.
 * The lower bound is zero: the dish may have had none at all.
 */
export const HIDDEN_MAX_GRAMS = 15;

/** How sure the simulator is about a dish it knows by name. */
export const DISH_CONFIDENCE_KNOWN = 0.9;
/** How sure it is about a dish the user typed by hand. */
export const DISH_CONFIDENCE_FREE_TEXT = 0.4;

/** The largest upload we accept (bytes). */
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

/** The image types we accept. */
export const ACCEPTED_PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

export type AcceptedPhotoType = (typeof ACCEPTED_PHOTO_TYPES)[number];

/** What kind of component a line is. */
export type PhotoComponentKind = "visible" | "hidden";

export interface PhotoComponent {
  /** The reference food this line is about. */
  foodItemId: string;
  nameFa: string;
  /** The estimate for the portions the user chose. */
  amountGrams: number;
  /** The lower end of the uncertainty range. */
  amountGramsMin: number;
  /** The upper end of the uncertainty range. */
  amountGramsMax: number;
  /** 0..1 — how sure the analysis is about this line. */
  confidence: number;
  kind: PhotoComponentKind;
  /** The food's own unit, so the user can edit in the unit they know. */
  unit: string;
  quantity: number;
  /** True when the user must look at this line before it is logged. */
  needsReview: boolean;
}

/** A question about something a photo cannot show. */
export type PhotoQuestionKind = "oil" | "sauce";

export interface PhotoQuestion {
  kind: PhotoQuestionKind;
  questionFa: string;
  /** The food the question is about (the oil). null for a generic sauce. */
  foodItemId: string | null;
  nameFa: string;
  /** The range the answer is expected to fall in. */
  amountGramsMin: number;
  amountGramsMax: number;
  confidence: number;
}

export interface PhotoAnalysisProposal {
  /** Where the proposal came from. Always shown to the user. */
  source: PhotoAnalysisSource;
  /** The rule set or model that produced it. */
  modelVersion: string;
  /** True when the analysis believes the picture shows food. */
  isFoodImage: boolean;
  /** The dish the components belong to. */
  dishNameFa: string | null;
  /** 0..1 — how sure the analysis is about the DISH (not about the photo). */
  confidence: number;
  /** How many portions of the dish the proposal is for. */
  portions: number;
  components: PhotoComponent[];
  questions: PhotoQuestion[];
  /** The Persian warnings — always shown, never hidden. */
  warnings: string[];
}

/* ------------------------------------------------------------- the rules */

/** One ingredient of the chosen dish, as the simulator sees it. */
export interface SimulatorIngredient {
  foodItemId: string;
  nameFa: string;
  /** The grams for the WHOLE recipe. */
  amountGrams: number;
  /** The recipe's serving count. */
  recipeServings: number;
  /** The food's category — `oil` marks a hidden ingredient. */
  category: string | null;
  /** The food's own portion table, so the line can be edited in real units. */
  portions: Array<{ unit: string; labelFa: string | null; gramsPerUnit: number | null }>;
}

/** Round to the nearest 5 g — the shopper's scale, not the analyst's. */
export function roundToStep(grams: number, step = 5): number {
  if (!Number.isFinite(grams) || grams <= 0) return 0;
  return Math.max(step, Math.round(grams / step) * step);
}

/**
 * The uncertainty range of a visible component.
 *
 * A photo shows the food but cannot weigh it, so the range is the estimate
 * plus/minus a quarter. The range never collapses to a single number —
 * that would be a claim of exactness the picture cannot support. The ends
 * are FLOORED and CEILED to the step, so the estimate always lies inside
 * the range.
 */
export function visibleRange(estimateGrams: number): {
  min: number;
  max: number;
} {
  const estimate = Math.max(0, estimateGrams);
  const low = Math.max(0, Math.floor((estimate * (1 - VISIBLE_UNCERTAINTY)) / 5) * 5);
  const high = Math.ceil((estimate * (1 + VISIBLE_UNCERTAINTY)) / 5) * 5;
  // The range is a range: it must have room, even for a tiny estimate.
  return { min: low, max: Math.max(high, low + 5) };
}

/** The range of a hidden ingredient: it may be nothing at all. */
export function hiddenRange(maxGrams = HIDDEN_MAX_GRAMS): {
  min: number;
  max: number;
} {
  return { min: 0, max: Math.max(0, roundToStep(maxGrams, 5)) };
}

/**
 * The unit a line should be edited in.
 *
 * The unit must come from the FOOD'S OWN portion table — never a global
 * unit (spec 5.4). Grams are the fallback when the food has no unit.
 */
export function pickEditableUnit(
  portions: SimulatorIngredient["portions"],
): { unit: string; gramsPerUnit: number | null } {
  const usable = portions.find(
    (p) => p.gramsPerUnit != null && p.gramsPerUnit > 0 && p.unit !== "g" && p.unit !== "kg",
  );
  if (usable) return { unit: usable.unit, gramsPerUnit: usable.gramsPerUnit };
  return { unit: "g", gramsPerUnit: null };
}

/** How many portions the proposal is for — a whole dish may be half a portion. */
export const PORTION_CHOICES = [0.5, 1, 1.5, 2] as const;

export function isValidPortions(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= 5
  );
}

/**
 * Build the simulator's proposal for a chosen dish.
 *
 * The proposal is built from the dish's REAL ingredients: the grams of one
 * portion, scaled by how many portions the user says they ate. Hidden
 * ingredients (oil) never become lines here — they become questions.
 */
export function buildSimulatorProposal(input: {
  dishNameFa: string | null;
  ingredients: readonly SimulatorIngredient[];
  portions?: number;
  /** True when the dish was typed by hand rather than picked from the library. */
  freeText?: boolean;
  /**
   * P4-T04 — when the dish came from the gateway's vision model (not the
   * manual selection), the proposal carries the model as its source, the
   * model's version and the model's dish confidence.
   */
  source?: PhotoAnalysisSource;
  modelVersion?: string;
  confidence?: number;
}): PhotoAnalysisProposal {
  const portions = isValidPortions(input.portions) ? input.portions : 1;
  const components: PhotoComponent[] = [];
  const questions: PhotoQuestion[] = [];
  const warnings: string[] = [];

  for (const ingredient of input.ingredients) {
    const recipeServings =
      ingredient.recipeServings > 0 ? ingredient.recipeServings : 1;
    // One portion of the dish, scaled to how many portions the user ate.
    const perPortion = ingredient.amountGrams / recipeServings;
    const estimate = perPortion * portions;

    if (isHiddenCategory(ingredient.category)) {
      // A photo cannot show how much oil went in — so we ASK.
      questions.push({
        kind: ingredient.category === "oil" ? "oil" : "sauce",
        questionFa:
          ingredient.category === "oil"
            ? `چقدر ${ingredient.nameFa} اضافه شد؟ (از عکس معلوم نیست)`
            : `چقدر ${ingredient.nameFa} در غذا بود؟ (از عکس معلوم نیست)`,
        foodItemId: ingredient.foodItemId,
        nameFa: ingredient.nameFa,
        amountGramsMin: 0,
        amountGramsMax: hiddenRange().max,
        confidence: DISH_CONFIDENCE_FREE_TEXT,
      });
      continue;
    }

    if (!Number.isFinite(estimate) || estimate <= 0) continue;

    const range = visibleRange(estimate);
    const editable = pickEditableUnit(ingredient.portions);
    components.push({
      foodItemId: ingredient.foodItemId,
      nameFa: ingredient.nameFa,
      amountGrams: roundToStep(estimate),
      amountGramsMin: range.min,
      amountGramsMax: range.max,
      confidence: DISH_CONFIDENCE_KNOWN,
      kind: "visible",
      unit: editable.unit,
      quantity:
        editable.gramsPerUnit && editable.gramsPerUnit > 0
          ? Math.round((estimate / editable.gramsPerUnit) * 100) / 100
          : roundToStep(estimate),
      needsReview: true,
    });
  }

  // A sauce is never visible in a picture — always ask, whatever the dish.
  if (!questions.some((q) => q.kind === "sauce")) {
    questions.push({
      kind: "sauce",
      questionFa: "سس یا خورش اضافه داشت؟ (از عکس معلوم نیست)",
      foodItemId: null,
      nameFa: "سس",
      amountGramsMin: 0,
      amountGramsMax: hiddenRange().max,
      confidence: DISH_CONFIDENCE_FREE_TEXT,
    });
  }

  const fromModel = input.source === "model";
  warnings.push(
    fromModel
      ? "عکس با مدل تصویری گیت‌وی تحلیل شد — اجزا از روی دستور واقعی این غذا پیشنهاد شده‌اند."
      : "عکس هنوز با مدل واقعی تحلیل نشده است — اجزا از روی غذایی که خودتان انتخاب کردید پیشنهاد شده است.",
  );
  warnings.push("مقدارها تخمینی‌اند و بازهٔ عدم‌قطعیت دارند؛ عدد نهایی بعد از تأیید شما از دیتابیس مرجع حساب می‌شود.");

  return {
    source: input.source ?? "simulator",
    modelVersion: input.modelVersion ?? PHOTO_SIMULATOR_VERSION,
    isFoodImage: true,
    dishNameFa: input.dishNameFa,
    confidence:
      input.confidence ??
      (input.freeText ? DISH_CONFIDENCE_FREE_TEXT : DISH_CONFIDENCE_KNOWN),
    portions,
    components,
    questions,
    warnings,
  };
}

/** Is this category something a photo cannot show? */
export function isHiddenCategory(category: string | null | undefined): boolean {
  return isHiddenFoodCategory(category);
}

/* ------------------------------------------------- the user's corrections */

/** One line as the user edited it. */
export interface PhotoCorrection {
  foodItemId: string;
  /**
   * The amount the user settled on — in GRAMS.
   *
   * The photo flow works in grams on purpose: the proposal's range is in
   * grams, so the correction is in grams too. Carrying a separate
   * `quantity` + `unit` pair would let the two disagree (a "cup" quantity
   * of 60 grams), and the server recomputes grams from the food's own
   * portion table — a mismatch would silently multiply the numbers.
   */
  amountGrams: number;
}

export interface PhotoCorrectionIssue {
  path: string;
  messageFa: string;
}

/**
 * Validate the user's corrections.
 *
 * The client may correct the amounts, but it may NOT send nutrition: the
 * numbers are computed from the reference database after this validation.
 */
export function validatePhotoCorrections(input: {
  mealType?: string;
  portions?: number;
  items?: PhotoCorrection[];
  answers?: Record<string, number>;
}): { valid: boolean; issues: PhotoCorrectionIssue[] } {
  const issues: PhotoCorrectionIssue[] = [];

  if (!input.mealType) {
    issues.push({ path: "mealType", messageFa: "نوع وعده را انتخاب کنید." });
  }
  if (input.portions != null && !isValidPortions(input.portions)) {
    issues.push({ path: "portions", messageFa: "تعداد پرس معتبر نیست." });
  }

  const items = Array.isArray(input.items) ? input.items : [];
  if (items.length === 0) {
    issues.push({ path: "items", messageFa: "حداقل یک قلم به وعده اضافه کنید." });
  }

  items.forEach((item, index) => {
    const at = `items[${index}]`;
    if (!item.foodItemId || !item.foodItemId.trim()) {
      issues.push({ path: at, messageFa: "غذای هر قلم را انتخاب کنید." });
      return;
    }
    const grams = Number(item.amountGrams);
    if (!Number.isFinite(grams) || grams <= 0) {
      issues.push({ path: `${at}.amountGrams`, messageFa: "مقدار گرم معتبر نیست." });
      return;
    }
    // A plate cannot hold five kilos of one ingredient — but we do not guess:
    // the upper bound is generous and only catches obvious typos.
    if (grams >= 5000) {
      issues.push({ path: `${at}.amountGrams`, messageFa: "مقدار گرم بیش از حد بزرگ است." });
      return;
    }
  });

  const answers = input.answers ?? {};
  for (const [key, value] of Object.entries(answers)) {
    const grams = Number(value);
    if (!Number.isFinite(grams) || grams < 0) {
      issues.push({ path: `answers.${key}`, messageFa: "پاسخ معتبر نیست." });
    }
  }

  return { valid: issues.length === 0, issues };
}

/* -------------------------------------------------------------- helpers */

/**
 * How the range is shown.
 *
 * A range in grams reads as a range; above a kilogram it reads in kilograms
 * — the same way a scale in a Persian shop reads.
 */
export function formatPhotoRange(min: number, max: number): string {
  const low = Math.max(0, Math.round(min));
  const high = Math.max(low, Math.round(max));
  if (high < 1000) {
    return `${low.toLocaleString("fa-IR")} تا ${high.toLocaleString("fa-IR")} گرم`;
  }
  const lowKg = Math.round((low / 1000) * 10) / 10;
  const highKg = Math.round((high / 1000) * 10) / 10;
  return `${lowKg.toLocaleString("fa-IR", { maximumFractionDigits: 1 })} تا ${highKg.toLocaleString("fa-IR", { maximumFractionDigits: 1 })} کیلوگرم`;
}

/**
 * The confidence as a Persian word — a percentage alone reads as a fake
 * precision, a word reads as a judgement.
 */
export function confidenceLabelFa(confidence: number): string {
  if (confidence >= 0.85) return "اطمینان بالا";
  if (confidence >= 0.6) return "اطمینان متوسط";
  if (confidence >= 0.35) return "اطمینان کم";
  return "اطمینان خیلی کم";
}

/** The source as a Persian phrase — the spec demands showing the source. */
export function analysisSourceLabelFa(source: PhotoAnalysisSource): string {
  return source === "simulator"
    ? "شبیه‌ساز قواعد قطعی (هنوز مدل واقعی وصل نشده)"
    : "مدل تحلیل تصویر";
}
