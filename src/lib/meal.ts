/**
 * Meal logging domain rules (P1-T05).
 *
 * Pure logic only — no DB, no UI. Everything scientific (unit → grams,
 * nutrient scaling) comes from the health engine; this file validates input
 * and maps the Persian-facing vocabulary.
 */

export const MEAL_TYPES = [
  "breakfast",
  "morning_snack",
  "lunch",
  "afternoon_snack",
  "dinner",
  "other",
] as const;

export type MealType = (typeof MEAL_TYPES)[number];

export const MEAL_TYPE_LABELS_FA: Record<MealType, string> = {
  breakfast: "صبحانه",
  morning_snack: "میان‌وعده صبح",
  lunch: "ناهار",
  afternoon_snack: "میان‌وعده عصر",
  dinner: "شام",
  other: "سایر",
};

export const MEAL_SOURCE_LABELS_FA: Record<string, string> = {
  manual: "دستی",
  photo: "عکس",
  barcode: "بارکد",
  voice: "صدا",
  recipe: "رسپی",
  restaurant: "رستوران",
  ai: "دستیار هوشمند",
};

export function isMealType(value: unknown): value is MealType {
  return typeof value === "string" && (MEAL_TYPES as readonly string[]).includes(value);
}

export interface MealItemInput {
  /** Reference food (from the reference DB or the user's own foods). */
  foodItemId?: string | null;
  /** Display name; when given for a reference food it is just a snapshot. */
  customNameFa?: string | null;
  /** How many units (e.g. 2 "لیوان"). */
  quantity?: number;
  /** Unit chosen by the user — must exist in this food's own portions. */
  unit?: string;
  /** Direct gram amount; used only when no unit is given. */
  amountGrams?: number;
}

export interface MealInput {
  mealType?: string;
  /** ISO datetime; defaults to now. */
  loggedAt?: string;
  source?: string;
  notes?: string | null;
  items?: MealItemInput[];
}

export interface ValidatedMealItem {
  foodItemId: string | null;
  customNameFa: string | null;
  quantity: number;
  unit: string;
  amountGrams: number;
}

export interface ValidatedMeal {
  mealType: MealType;
  loggedAt: Date;
  source: string;
  notes: string | null;
  items: ValidatedMealItem[];
}

export interface ValidationIssue {
  path: string;
  messageFa: string;
}

/**
 * Validate a meal payload. Returns the normalized meal and the list of
 * Persian error messages (empty list = valid).
 */
export function validateMealInput(input: MealInput): {
  valid: boolean;
  meal: ValidatedMeal | null;
  issues: ValidationIssue[];
} {
  const issues: ValidationIssue[] = [];

  if (!isMealType(input.mealType)) {
    issues.push({ path: "mealType", messageFa: "نوع وعده را انتخاب کنید." });
  }

  let loggedAt = new Date();
  if (input.loggedAt) {
    const parsed = new Date(input.loggedAt);
    if (Number.isNaN(parsed.getTime())) {
      issues.push({ path: "loggedAt", messageFa: "زمان ثبت معتبر نیست." });
    } else {
      loggedAt = parsed;
    }
  }

  const rawItems = Array.isArray(input.items) ? input.items : [];
  if (rawItems.length === 0) {
    issues.push({ path: "items", messageFa: "حداقل یک قلم به وعده اضافه کنید." });
  }

  const items: ValidatedMealItem[] = [];
  rawItems.forEach((item, index) => {
    const at = `items[${index}]`;
    const foodItemId = typeof item.foodItemId === "string" && item.foodItemId.trim() ? item.foodItemId.trim() : null;
    const customNameFa = typeof item.customNameFa === "string" && item.customNameFa.trim() ? item.customNameFa.trim() : null;
    if (!foodItemId && !customNameFa) {
      issues.push({ path: at, messageFa: "غذای هر قلم را انتخاب کنید." });
      return;
    }
    if (foodItemId && customNameFa) {
      issues.push({
        path: at,
        messageFa: "برای هر قلم یا غذای مرجع انتخاب کنید یا نام آزاد بنویسید.",
      });
      return;
    }

    const quantity = item.quantity == null ? 1 : Number(item.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      issues.push({ path: `${at}.quantity`, messageFa: "مقدار باید عددی بزرگ‌تر از صفر باشد." });
      return;
    }

    const unit = typeof item.unit === "string" && item.unit.trim() ? item.unit.trim() : "g";
    // For a reference food the server recomputes the grams from the food's own
    // unit table, so amountGrams is optional there. A free-text item has no
    // reference table, so the gram amount must be given.
    const rawGrams = item.amountGrams == null ? NaN : Number(item.amountGrams);
    let amountGrams = rawGrams;
    if (foodItemId) {
      amountGrams = Number.isFinite(rawGrams) && rawGrams > 0 ? rawGrams : 0;
    } else if (!Number.isFinite(rawGrams) || rawGrams <= 0) {
      issues.push({ path: `${at}.amountGrams`, messageFa: "مقدار گرم معتبر نیست." });
      return;
    }

    items.push({ foodItemId, customNameFa, quantity, unit, amountGrams });
  });

  if (issues.length > 0) return { valid: false, meal: null, issues };

  return {
    valid: true,
    issues: [],
    meal: {
      mealType: input.mealType as MealType,
      loggedAt,
      source: typeof input.source === "string" && input.source.trim() ? input.source.trim() : "manual",
      notes: typeof input.notes === "string" && input.notes.trim() ? input.notes.trim() : null,
      items,
    },
  };
}

/**
 * Build the UTC bounds of a calendar day in the user's timezone.
 * Times are stored in UTC (spec 14.5) but the day a user means is their own
 * local day — Tehran (UTC+03:30) in the current product.
 */
export function dayBoundsUtc(date: string, timeZone = "Asia/Tehran"): { start: Date; end: Date } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new RangeError(`invalid date "${date}", expected YYYY-MM-DD`);
  const [, y, m, d] = match;
  const year = Number(y);
  const month = Number(m);
  const day = Number(d);

  const offsetAt = (instant: Date): number => {
    const dtf = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour12: false,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    const parts = dtf.formatToParts(instant);
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
    const asUtc = Date.UTC(
      get("year"),
      get("month") - 1,
      get("day"),
      get("hour") % 24,
      get("minute"),
      get("second"),
    );
    return asUtc - instant.getTime();
  };

  const naive = new Date(Date.UTC(year, month - 1, day, 0, 0, 0));
  let offset = offsetAt(naive);
  // One refinement pass settles the DST edge cases.
  const refined = offsetAt(new Date(naive.getTime() - offset));
  if (refined !== offset) offset = refined;

  const start = new Date(naive.getTime() - offset);
  const end = new Date(start.getTime() + 24 * 3600 * 1000);
  return { start, end };
}

/** Today in the user's timezone as YYYY-MM-DD. */
export function todayInTimeZone(timeZone = "Asia/Tehran", now = new Date()): string {
  const dtf = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  return dtf.format(now);
}
