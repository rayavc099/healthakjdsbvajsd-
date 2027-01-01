/**
 * Weight-trend rules (P1-T08).
 *
 * The spec is strict about what may be concluded from weight data
 * (spec 4.2 and the Adaptive Energy Engine note):
 *  - a trend is a MOVING AVERAGE, never a single weigh-in;
 *  - one week of data is NOT enough to conclude anything;
 *  - short-term change is mostly water/glycogen/salt, so the UI must say so;
 *  - BMI is a screening tool and is never shown without the weight trend
 *    and the waist measurement.
 */

export const MIN_WEIGHT_KG = 20;
export const MAX_WEIGHT_KG = 400;

/** Minimum number of weigh-ins before any trend may be stated at all. */
export const MIN_ENTRIES_FOR_TREND = 4;
/** Days of data required before the trend may be called reliable. */
export const MIN_DAYS_FOR_HIGH_CONFIDENCE = 21;
/** A window shorter than this is "too short to conclude from" (spec: one week is forbidden). */
export const MIN_DAYS_FOR_ANY_CONCLUSION = 14;

export type TrendDirection = "up" | "down" | "flat" | "unknown";
export type TrendConfidence = "low" | "medium" | "high";

export interface WeightPoint {
  /** ISO date (YYYY-MM-DD) in the user's timezone. */
  date: string;
  weightKg: number;
  /** 7-day moving average of the weigh-ins up to this point, or null before enough data. */
  movingAverageKg: number | null;
}

export interface WeightTrend {
  direction: TrendDirection;
  /** Change per week, in kg, based on the moving averages. Null when unknown. */
  changePerWeekKg: number | null;
  /** The moving average at the end of the window. */
  latestAverageKg: number | null;
  confidence: TrendConfidence;
  entryCount: number;
  /** Number of distinct days covered by the window. */
  dayCount: number;
  /** Persian explanation shown to the user. */
  messageFa: string;
}

/**
 * Group weigh-ins per day and sort ascending.
 * The LAST weigh-in of a calendar day wins (the most recent measurement),
 * regardless of the order the entries come in.
 */
export function dailyWeights(
  entries: Array<{ measuredAt: string; weightKg: number }>,
): Array<{ date: string; weightKg: number }> {
  const byDay = new Map<string, { weightKg: number; measuredAt: string }>();
  for (const entry of entries) {
    const date = entry.measuredAt.slice(0, 10);
    const existing = byDay.get(date);
    if (!existing || entry.measuredAt > existing.measuredAt) {
      byDay.set(date, { weightKg: entry.weightKg, measuredAt: entry.measuredAt });
    }
  }
  return Array.from(byDay.entries())
    .map(([date, value]) => ({ date, weightKg: value.weightKg }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** Minimum weigh-ins a calendar window must contain to be trusted. */
export const MIN_POINTS_IN_WINDOW = 3;

/**
 * The average of the weigh-ins inside a CALENDAR window of `windowDays`
 * days ending at `targetDate` (inclusive).
 *
 * A calendar window (not "the last N weigh-ins") is what makes the number
 * honest: a gap of several days must not silently widen the average.
 */
export function calendarMovingAverage(
  daily: Array<{ date: string; weightKg: number }>,
  targetDate: string,
  windowDays = 7,
): { average: number; points: number } | null {
  const target = Date.parse(`${targetDate}T00:00:00Z`);
  if (Number.isNaN(target)) return null;
  const from = target - (windowDays - 1) * 24 * 3600 * 1000;
  const slice = daily.filter((d) => {
    const t = Date.parse(`${d.date}T00:00:00Z`);
    return t >= from && t <= target;
  });
  if (slice.length === 0) return null;
  const average = slice.reduce((acc, d) => acc + d.weightKg, 0) / slice.length;
  return { average: round1(average), points: slice.length };
}

/**
 * The 7-day moving average series.
 * Each point averages the weigh-ins of the last 7 calendar days (inclusive).
 */
export function movingAverageSeries(
  daily: Array<{ date: string; weightKg: number }>,
  windowDays = 7,
): WeightPoint[] {
  return daily.map((point) => {
    const window = calendarMovingAverage(daily, point.date, windowDays);
    return {
      date: point.date,
      weightKg: point.weightKg,
      movingAverageKg: window ? window.average : null,
    };
  });
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * The trend of a window of weigh-ins.
 * Nothing is concluded when there is not enough data — the result carries a
 * Persian message saying so instead of a fake direction.
 */
export function computeWeightTrend(
  entries: Array<{ measuredAt: string; weightKg: number }>,
  options: { goalWeightKg?: number | null } = {},
): { points: WeightPoint[]; trend: WeightTrend } {
  const daily = dailyWeights(entries);
  const points = movingAverageSeries(daily);

  const dayCount = daily.length;
  const entryCount = entries.length;
  const first = daily[0];
  const last = daily[daily.length - 1];

  const base: Omit<WeightTrend, "direction" | "changePerWeekKg" | "messageFa"> = {
    latestAverageKg: points.length > 0 ? points[points.length - 1].movingAverageKg : null,
    confidence: "low",
    entryCount,
    dayCount,
  };

  // Not enough weigh-ins at all.
  if (dayCount < 2 || !first || !last) {
    return {
      points,
      trend: {
        ...base,
        direction: "unknown",
        changePerWeekKg: null,
        confidence: "low",
        messageFa: "هنوز داده کافی برای گفتن درباره روند نداری. حداقل چند روز ثبت وزن ادامه بده.",
      },
    };
  }

  // The moving average needs a full week to be meaningful.
  const hasFullWindow = dayCount >= 7;
  const averages = points.map((p) => p.movingAverageKg).filter((v): v is number => v != null);
  const spanDays = daySpanDays(first.date, last.date);

  // Too short to conclude anything (spec: concluding from one week is forbidden).
  if (spanDays < MIN_DAYS_FOR_ANY_CONCLUSION || !hasFullWindow) {
    return {
      points,
      trend: {
        ...base,
        direction: "unknown",
        changePerWeekKg: null,
        confidence: "low",
        messageFa:
          "داده هنوز کم است؛ از کمتر از دو هفته نمی‌شود درباره روند نتیجه‌گیری کرد. تغییرهای کوتاه‌مدت وزن بیشتر آب و گلیکوژن و نمک است تا چربی.",
      },
    };
  }

  // The weekly change is the difference between the latest 7-day moving
  // average and the one exactly 7 calendar days earlier — the standard way to
  // read a moving average, and never a single weigh-in. Both windows need a
  // few weigh-ins, otherwise the difference would be an artefact of a gap.
  const windowDays = 7;
  const latestWindow = calendarMovingAverage(daily, last.date, windowDays);
  const previousDate = new Date(Date.parse(`${last.date}T00:00:00Z`) - windowDays * 24 * 3600 * 1000)
    .toISOString()
    .slice(0, 10);
  const previousWindow = calendarMovingAverage(daily, previousDate, windowDays);
  if (
    !latestWindow ||
    !previousWindow ||
    latestWindow.points < MIN_POINTS_IN_WINDOW ||
    previousWindow.points < MIN_POINTS_IN_WINDOW
  ) {
    return {
      points,
      trend: {
        ...base,
        direction: "unknown",
        changePerWeekKg: null,
        confidence: "low",
        messageFa:
          "برای دیدن روند هفتگی به داده بیشتری نیاز است؛ در بازه‌هایی که کمتر از چند روز وزن ثبت کرده‌ای نمی‌شود نتیجه‌گیری کرد. تغییرهای کوتاه‌مدت وزن بیشتر آب و گلیکوژن و نمک است تا چربی.",
      },
    };
  }
  const difference = latestWindow.average - previousWindow.average;
  const changePerWeekKg = round1(difference);

  const direction: TrendDirection =
    Math.abs(changePerWeekKg) < 0.2 ? "flat" : changePerWeekKg > 0 ? "up" : "down";

  // The covered window counts inclusively: 21 daily weigh-ins cover 21 days.
  const coveredDays = spanDays + 1;
  const confidence: TrendConfidence =
    coveredDays >= MIN_DAYS_FOR_HIGH_CONFIDENCE && entryCount >= MIN_ENTRIES_FOR_TREND * 2
      ? "high"
      : coveredDays >= MIN_DAYS_FOR_ANY_CONCLUSION && entryCount >= MIN_ENTRIES_FOR_TREND
        ? "medium"
        : "low";

  const directionFa =
    direction === "up" ? "کمی رو به بالا" : direction === "down" ? "کمی رو به پایین" : "تقریباً ثابت";
  const goalNote = options.goalWeightKg
    ? ` هدف وزن تو ${toFaDigits(round1(options.goalWeightKg))} کیلوگرم است.`
    : "";

  return {
    points,
    trend: {
      ...base,
      direction,
      changePerWeekKg,
      confidence,
      messageFa:
        `روند ${directionFa} است؛ حدود ${toFaDigits(Math.abs(changePerWeekKg))} کیلوگرم در هفته ` +
        `(بر اساس میانگین متحرک ۷ روزه). ` +
        `${goalNote} تغییرهای کوتاه‌مدت وزن بیشتر آب و گلیکوژن و نمک است تا چربی.`,
    },
  };
}

function daySpanDays(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / (24 * 3600 * 1000));
}

function toFaDigits(value: number): string {
  return String(value).replace(/[0-9]/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]);
}

/**
 * The weight-goal trajectory line (P4-T12): the anchor (خط منبری) and the
 * motivating goal path (هدف محرک) toward the target weight.
 *
 * The trajectory is a conservative PLAN, never a promise: the weekly rate is
 * kept inside a safe band and the note always says the real pace depends on
 * the user's adherence. When there is no goal or no target, `available` is
 * false and the payload carries no invented numbers.
 */
export interface WeightGoalLine {
  /** False when there is no usable goal (nothing is invented). */
  available: boolean;
  /** The anchor weight the trajectory starts from (خط منبری). */
  anchorWeightKg: number;
  /** The anchor date (YYYY-MM-DD), UTC-stable. */
  anchorDate: string;
  /** The motivating goal weight (هدف محرک). */
  targetWeightKg: number | null;
  /** Planned weekly change in kg, kept inside the safe band. */
  weeklyRateKg: number;
  /** Weeks to the projected target (0 when already at the target). */
  projectedWeeks: number;
  /** Projected target date (YYYY-MM-DD), or null when unknown. */
  projectedDate: string | null;
  /** Weekly trajectory points from the anchor to the target. */
  points: Array<{ date: string; weightKg: number }>;
  /** Persian note: the trajectory is an estimate, not a promise. */
  noteFa: string;
}

/** Safe planned weekly change, in kg (P4-T12). */
export const SAFE_WEEKLY_LOSE_KG = 0.75;
export const SAFE_WEEKLY_GAIN_KG = 0.5;

/**
 * Build the goal-line trajectory from an anchor weight to a target weight.
 * Pure function — no database, no clock: the caller supplies both dates.
 */
export function buildWeightGoalLine(input: {
  anchorWeightKg: number | null | undefined;
  anchorDate: string | null | undefined;
  targetWeightKg: number | null | undefined;
  goalType: string | null | undefined;
}): WeightGoalLine {
  const unavailable: WeightGoalLine = {
    available: false,
    anchorWeightKg: 0,
    anchorDate: "",
    targetWeightKg: input.targetWeightKg ?? null,
    weeklyRateKg: 0,
    projectedWeeks: 0,
    projectedDate: null,
    points: [],
    noteFa: "تا زمانی که هدف وزن مشخص باشد، خط هدف نمایش داده می‌شود.",
  };

  const anchor = input.anchorWeightKg;
  const target = input.targetWeightKg;
  if (
    anchor == null ||
    target == null ||
    !input.anchorDate ||
    (input.goalType !== "lose" && input.goalType !== "gain" && input.goalType !== "maintain")
  ) {
    return unavailable;
  }
  if (anchor < MIN_WEIGHT_KG || anchor > MAX_WEIGHT_KG) return unavailable;
  if (target < MIN_WEIGHT_KG || target > MAX_WEIGHT_KG) return unavailable;

  const anchorDate = input.anchorDate.slice(0, 10);
  const anchorTime = Date.parse(`${anchorDate}T00:00:00Z`);
  if (Number.isNaN(anchorTime)) return unavailable;

  const diff = target - anchor;
  const plannedRate =
    input.goalType === "gain"
      ? SAFE_WEEKLY_GAIN_KG
      : input.goalType === "lose"
        ? SAFE_WEEKLY_LOSE_KG
        : 0;
  // Never plan a weekly change that overshoots the remaining distance.
  // Rounded to 2 decimals (one decimal would turn 0.75 into 0.8, and the
  // projected-week count subtracts an epsilon so a float remainder just
  // above a whole week does not add a phantom extra week.
  const weeklyRateKg = Math.round(Math.min(plannedRate, Math.max(Math.abs(diff), 0.05)) * 100) / 100;
  const projectedWeeks =
    Math.abs(diff) < 0.05 || weeklyRateKg === 0
      ? 0
      : Math.ceil(Math.abs(diff) / weeklyRateKg - 1e-6);

  const step = Math.sign(diff);
  const points: Array<{ date: string; weightKg: number }> = [];
  for (let week = 0; week <= projectedWeeks; week += 1) {
    const date = new Date(anchorTime + week * 7 * 24 * 3600 * 1000)
      .toISOString()
      .slice(0, 10);
    const isLast = week === projectedWeeks;
    const weightKg = isLast ? round1(target) : round1(anchor + step * weeklyRateKg * week);
    points.push({ date, weightKg });
  }

  const projectedDate =
    projectedWeeks > 0 ? points[points.length - 1].date : new Date(anchorTime).toISOString().slice(0, 10);

  const goalWord =
    input.goalType === "lose" ? "کاهش" : input.goalType === "gain" ? "افزایش" : "حفظ";
  const noteFa =
    projectedWeeks === 0
      ? "هدف حفظ وزن است؛ خط هدف همان خط منبری است."
      : `خط هدف یک پیش‌بینی محافظه‌کارانه است، نه وعده: با نرخ ${weeklyRateKg} کیلوگرم در هفته ${goalWord} وزنی پیش‌بینی شده، ولی سرعت واقعی به التزام شما به تغذیه و تمرین بستگی دارد.`;

  return {
    available: true,
    anchorWeightKg: round1(anchor),
    anchorDate,
    targetWeightKg: round1(target),
    weeklyRateKg,
    projectedWeeks,
    projectedDate,
    points,
    noteFa,
  };
}

/** The guidance shown next to the weight input (consistent conditions). */
export const WEIGH_IN_GUIDANCE_FA = [
  "وزن‌کشی در ساعت ثابت صبح، بعد از دستشویی و پیش از خوردن صبحانه",
  "با همان لباس و همان ترازو",
  "روزی یک‌بار کافی است؛ چند بار در روز فقط نوسان آب بدن را نشان می‌دهد",
];

/** Validate a weight value before it reaches the database. */
export function validateWeight(weightKg: unknown): { valid: boolean; value: number; messageFa: string | null } {
  const value = Number(weightKg);
  if (!Number.isFinite(value)) {
    return { valid: false, value: 0, messageFa: "وزن را به‌صورت عدد وارد کنید." };
  }
  if (value < MIN_WEIGHT_KG || value > MAX_WEIGHT_KG) {
    return {
      valid: false,
      value: 0,
      messageFa: `وزن باید بین ${MIN_WEIGHT_KG} تا ${MAX_WEIGHT_KG} کیلوگرم باشد.`,
    };
  }
  return { valid: true, value: Math.round(value * 10) / 10, messageFa: null };
}
