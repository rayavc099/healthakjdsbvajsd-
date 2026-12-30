/**
 * Water domain rules (P1-T07).
 *
 * The spec (section 7) is explicit: the water goal is an ADJUSTABLE GENERAL
 * GUIDE, never a medical order. Everything here therefore stays a guide and
 * the UI must show the disclaimer next to any goal the user sets.
 */
import { toFaDigits } from "./fa";

export const BEVERAGE_TYPES = ["water", "tea", "coffee", "juice", "other"] as const;
export type BeverageType = (typeof BEVERAGE_TYPES)[number];

export const BEVERAGE_LABELS_FA: Record<BeverageType, string> = {
  water: "آب",
  tea: "چای",
  coffee: "قهوه",
  juice: "آب‌میوه",
  other: "سایر",
};

export const DEFAULT_GLASS_ML = 250;
export const MIN_GOAL_ML = 500;
export const MAX_GOAL_ML = 8000;
export const MIN_GLASS_ML = 50;
export const MAX_GLASS_ML = 2000;

export function isBeverageType(value: unknown): value is BeverageType {
  return typeof value === "string" && (BEVERAGE_TYPES as readonly string[]).includes(value);
}

export interface WaterPreferencesInput {
  /** null = use the engine estimate. */
  goalMl?: number | null;
  glassMl?: number;
  quickAmountsMl?: number[];
  reminderEnabled?: boolean;
  reminderStartHour?: number;
  reminderEndHour?: number;
  reminderIntervalMinutes?: number;
}

export interface WaterPreferences {
  goalMl: number | null;
  glassMl: number;
  quickAmountsMl: number[];
  reminderEnabled: boolean;
  reminderStartHour: number;
  reminderEndHour: number;
  reminderIntervalMinutes: number;
}

export interface WaterPreferenceIssue {
  path: string;
  messageFa: string;
}

export function defaultWaterPreferences(): WaterPreferences {
  return {
    goalMl: null,
    glassMl: DEFAULT_GLASS_ML,
    quickAmountsMl: [250, 500],
    reminderEnabled: false,
    reminderStartHour: 8,
    reminderEndHour: 22,
    reminderIntervalMinutes: 120,
  };
}

/** Validate the water preferences the user set. */
export function validateWaterPreferences(input: WaterPreferencesInput): {
  valid: boolean;
  preferences: WaterPreferences | null;
  issues: WaterPreferenceIssue[];
} {
  const issues: WaterPreferenceIssue[] = [];
  const prefs = defaultWaterPreferences();

  if (input.goalMl !== undefined && input.goalMl !== null) {
    const goal = Number(input.goalMl);
    if (!Number.isFinite(goal) || goal < MIN_GOAL_ML || goal > MAX_GOAL_ML) {
      issues.push({
        path: "goalMl",
        messageFa: `هدف آب باید بین ${MIN_GOAL_ML} تا ${MAX_GOAL_ML} میلی‌لیتر باشد.`,
      });
    } else {
      prefs.goalMl = Math.round(goal / 50) * 50;
    }
  }

  if (input.glassMl !== undefined) {
    const glass = Number(input.glassMl);
    if (!Number.isFinite(glass) || glass < MIN_GLASS_ML || glass > MAX_GLASS_ML) {
      issues.push({
        path: "glassMl",
        messageFa: `حجم لیوان باید بین ${MIN_GLASS_ML} تا ${MAX_GLASS_ML} میلی‌لیتر باشد.`,
      });
    } else {
      prefs.glassMl = Math.round(glass);
    }
  }

  if (input.quickAmountsMl !== undefined) {
    const list = Array.isArray(input.quickAmountsMl) ? input.quickAmountsMl : [];
    const clean = list
      .map((n) => Number(n))
      .filter((n) => Number.isFinite(n) && n >= MIN_GLASS_ML && n <= MAX_GLASS_ML)
      .map((n) => Math.round(n));
    if (clean.length !== list.length) {
      issues.push({ path: "quickAmountsMl", messageFa: "یکی از حجم‌های پرتکرار معتبر نیست." });
    }
    prefs.quickAmountsMl = Array.from(new Set(clean)).slice(0, 4);
  }

  if (input.reminderEnabled !== undefined) {
    prefs.reminderEnabled = Boolean(input.reminderEnabled);
  }

  const start = input.reminderStartHour;
  const end = input.reminderEndHour;
  if (start !== undefined) {
    if (!Number.isInteger(start) || start < 0 || start > 23) {
      issues.push({ path: "reminderStartHour", messageFa: "ساعت شروع یادآوری معتبر نیست." });
    } else {
      prefs.reminderStartHour = start;
    }
  }
  if (end !== undefined) {
    if (!Number.isInteger(end) || end < 0 || end > 23) {
      issues.push({ path: "reminderEndHour", messageFa: "ساعت پایان یادآوری معتبر نیست." });
    } else {
      prefs.reminderEndHour = end;
    }
  }
  if (prefs.reminderStartHour >= prefs.reminderEndHour) {
    issues.push({
      path: "reminderEndHour",
      messageFa: "ساعت پایان باید بعد از ساعت شروع باشد.",
    });
  }

  if (input.reminderIntervalMinutes !== undefined) {
    const interval = Number(input.reminderIntervalMinutes);
    if (!Number.isInteger(interval) || interval < 30 || interval > 720) {
      issues.push({
        path: "reminderIntervalMinutes",
        messageFa: "فاصله یادآوری باید بین ۳۰ تا ۷۲۰ دقیقه باشد.",
      });
    } else {
      prefs.reminderIntervalMinutes = interval;
    }
  }

  if (issues.length > 0) return { valid: false, preferences: null, issues };
  return { valid: true, preferences: prefs, issues: [] };
}

/**
 * The in-app reminder state for a moment in time.
 * In the MVP the reminder lives inside the app (no push service), so the app
 * asks this function whether a nudge should be shown right now.
 */
export function reminderState(
  preferences: WaterPreferences,
  localHour: number,
  localMinutes: number,
  consumedMl: number,
  goalMl: number,
): { due: boolean; messageFa: string | null } {
  if (!preferences.reminderEnabled) return { due: false, messageFa: null };
  if (localHour < preferences.reminderStartHour || localHour >= preferences.reminderEndHour) {
    return { due: false, messageFa: null };
  }
  // Only nudge when the user is actually behind their own goal.
  if (goalMl > 0 && consumedMl >= goalMl) return { due: false, messageFa: null };

  const minutesIntoWindow = (localHour - preferences.reminderStartHour) * 60 + localMinutes;
  const slot = Math.floor(minutesIntoWindow / preferences.reminderIntervalMinutes);
  const slotStartMinute = preferences.reminderStartHour * 60 + slot * preferences.reminderIntervalMinutes;
  const nowMinute = localHour * 60 + localMinutes;
  // Show the nudge in the first 20 minutes of each slot.
  if (nowMinute - slotStartMinute > 20) return { due: false, messageFa: null };

  const remaining = Math.max(0, goalMl - consumedMl);
  return {
    due: true,
    messageFa:
      remaining > 0
        ? `یادآوری آب: ${toFaDigits(remaining)} میلی‌لیتر تا هدف امروزت باقی مانده.`
        : "یادآوری آب: یک لیوان دیگر نوشیدی چطور است؟",
  };
}

/** Millilitres of a beverage type that counts toward the water goal. */
export function countsTowardGoal(beverageType: string): boolean {
  return beverageType === "water";
}
