/**
 * Habit primitives (P5-T01, spec 11.4).
 *
 * Pure helpers: streak math over scheduled days, the preset catalog, and
 * schedule validation. Weekday indices follow `weekdayIndex` in
 * lib/meal-plan: 0 = Saturday … 6 = Friday (the Iranian week starts
 * on Saturday).
 *
 * The tone here is deliberately non-punitive (spec 11.4): the streak is a
 * gentle record, never a guilt trip — a broken streak is always an
 * invitation to start again, never a scolding.
 */
import { isValidIsoDate, weekdayIndex } from "./meal-plan";

export const WEEKDAY_OPTIONS_FA: Array<{ index: number; label: string }> = [
  { index: 0, label: "شنبه" },
  { index: 1, label: "یکشنبه" },
  { index: 2, label: "دوشنبه" },
  { index: 3, label: "سه‌شنبه" },
  { index: 4, label: "چهارشنبه" },
  { index: 5, label: "پنجشنبه" },
  { index: 6, label: "جمعه" },
];

export interface HabitPreset {
  key: string;
  title: string;
  description: string;
  color: string;
  schedule: number[];
}

/** The preset habit catalog (P5-T01). */
export const HABIT_PRESETS_FA: HabitPreset[] = [
  {
    key: "exercise",
    title: "تمرین روزانه",
    description: "هر روز کم‌کم حرکت کن — حتی چند دقیقه",
    color: "#16a34a",
    schedule: [0, 1, 2, 3, 4, 5, 6],
  },
  {
    key: "water",
    title: "آب نوشیدن",
    description: "این روز را با آب شروع کن",
    color: "#0891b2",
    schedule: [0, 1, 2, 3, 4, 5, 6],
  },
  {
    key: "sleep",
    title: "خواب منظم",
    description: "ساعت خواب ثابت را رعایت کن",
    color: "#7c3aed",
    schedule: [0, 1, 2, 3, 4, 5, 6],
  },
  {
    key: "vegetables",
    title: "سبزیجات امروز",
    description: "حداقل یک سبزی در یکی از وعده‌ها",
    color: "#65a30d",
    schedule: [0, 1, 2, 3, 4, 5, 6],
  },
  {
    key: "walk",
    title: "قدم‌زنی",
    description: "پله‌ها را بالا بیا یا یک کوتاه قدم بزن",
    color: "#0d9488",
    schedule: [0, 1, 2, 3, 4, 5, 6],
  },
];

/** Warm, non-punitive Persian messages (spec 11.4: never a guilt trip). */
export const HABIT_TONE_FA = {
  completedToday: "انجام شد — این روزی دیگر به عادت‌های تو اضافه شد.",
  alreadyDone: "همین الان برای این روز ثبت شده بود.",
  notScheduledToday: "این عادت امروز در برنامه نیست؛ فردایی دوباره دارد.",
  streakOngoing: (streak: number) => `${streak} روز پیاپی! خوب پیش می‌ری — با همین روال ادامه بده.`,
  streakBroken: "سفر تو اینجا موقتاً قطع شد؛ این فقط یک روز است و هر زمانی می‌توانی دوباره شروع کن.",
  emptyToday: "هنوز عادت‌ی امروز ثبت نشده — هر شروعی بزرگ است.",
};

export interface HabitScheduleValidation {
  valid: boolean;
  schedule: number[];
  messageFa: string | null;
}

/** Parse a serialized schedule ("[0,1,2]") into validated weekday indices. */
export function parseSchedule(raw: string): number[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const schedule = Array.from(
      new Set(
        parsed.filter((v): v is number => typeof v === "number" && Number.isInteger(v)),
      ),
    )
      .filter((v) => v >= 0 && v <= 6)
      .sort((a, b) => a - b);
    return schedule;
  } catch {
    return [];
  }
}

/** Validate a user-provided schedule: non-empty, weekday indices only. */
export function validateSchedule(value: unknown): HabitScheduleValidation {
  if (!Array.isArray(value) || value.length === 0) {
    return { valid: false, schedule: [], messageFa: "حداقل یک روز هفته را انتخاب کن." };
  }
  const invalid = value.some((v) => !Number.isInteger(v) || v < 0 || v > 6);
  if (invalid) {
    return { valid: false, schedule: [], messageFa: "روز‌های هفته باید اعداد صحیح بین ۰ تا ۶ باشند." };
  }
  const schedule = Array.from(new Set(value as number[])).sort((a, b) => a - b);
  return { valid: true, schedule, messageFa: null };
}

/** True when `isoDate` falls on a scheduled weekday. */
export function isScheduledOn(schedule: number[], isoDate: string): boolean {
  if (!isValidIsoDate(isoDate)) return false;
  return schedule.includes(weekdayIndex(isoDate));
}

/** The ISO date (YYYY-MM-DD) shifted by `days` days from `isoDate`. */
export function shiftDate(isoDate: string, days: number): string {
  const t = Date.parse(`${isoDate}T00:00:00.000Z`) + days * 24 * 3600 * 1000;
  return new Date(t).toISOString().slice(0, 10);
}

/**
 * The streak: consecutive SCHEDULED days ending at `todayIso` (or the most
 * recent scheduled day before it) that all have a completion. A scheduled
 * day with no completion — including today, when it has not been checked
 * off yet — breaks the streak to zero. Unscheduled days are skipped
 * silently, and the walk is bounded to one year so it can never loop.
 */
export function computeStreak(input: {
  completedDates: string[];
  schedule: number[];
  todayIso: string;
}): number {
  const { completedDates, schedule, todayIso } = input;
  if (!isValidIsoDate(todayIso) || schedule.length === 0) return 0;
  const done = new Set(completedDates);
  let streak = 0;
  let cursor = todayIso;
  for (let step = 0; step < 370; step += 1) {
    const idx = weekdayIndex(cursor);
    if (!schedule.includes(idx)) {
      cursor = shiftDate(cursor, -1);
      continue;
    }
    if (done.has(cursor)) {
      streak += 1;
      cursor = shiftDate(cursor, -1);
      continue;
    }
    break;
  }
  return streak;
}
