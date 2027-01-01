/**
 * Habit service (P5-T01, spec 11.4).
 *
 * Preset habits + personal habits, one check-off per habit per calendar
 * day (idempotent), and an honest streak. The tone is deliberately
 * non-punitive: a broken streak is an invitation to start again, never a
 * scolding — and nothing here is a guilt metric.
 *
 * All dates are calendar days in the USER'S timezone (todayInTimeZone),
 * stored as YYYY-MM-DD so one day has exactly one completion row.
 */
import { and, eq } from "drizzle-orm";
import { getDb } from "@/data/db";
import { habits as habitsTable, habitCompletions, users } from "@/data/schema";
import {
  HABIT_PRESETS_FA,
  HABIT_TONE_FA,
  computeStreak,
  isScheduledOn,
  parseSchedule,
  validateSchedule,
  WEEKDAY_OPTIONS_FA,
} from "@/lib/habits";
import { todayInTimeZone } from "@/lib/meal";
import { isValidIsoDate } from "@/lib/meal-plan";

export interface HabitView {
  id: string;
  title: string;
  description: string | null;
  presetKey: string | null;
  schedule: number[];
  scheduleLabelsFa: string[];
  color: string | null;
  active: boolean;
  /** Is this habit scheduled for today? */
  scheduledToday: boolean;
  /** Completed today (one check-off per scheduled day, idempotent). */
  doneCountToday: number;
  doneToday: boolean;
  streak: number;
  sortOrder: number;
}

export interface HabitsSummary {
  todayIso: string;
  total: number;
  /** Habits scheduled today that are already done. */
  doneToday: number;
  /** Scheduled-but-not-done count (shown gently, never as pressure). */
  remainingToday: number;
  messageFa: string;
}

function labelForSchedule(schedule: number[]): string[] {
  return schedule
    .map((index) => WEEKDAY_OPTIONS_FA.find((d) => d.index === index)?.label ?? "")
    .filter(Boolean);
}

/** Load the user's habits + all their completions, with today's date. */
async function loadHabitData(userId: string, timeZone?: string) {
  const db = getDb();
  const habitRows = await db
    .select()
    .from(habitsTable)
    .where(and(eq(habitsTable.userId, userId), eq(habitsTable.active, true)))
    .orderBy(habitsTable.sortOrder);
  const completionRows = await db
    .select()
    .from(habitCompletions)
    .where(eq(habitCompletions.userId, userId));

  const userRows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  const tz = timeZone ?? userRows[0]?.timezone ?? "Asia/Tehran";
  const todayIso = todayInTimeZone(tz);

  const byHabit = new Map<string, Set<string>>();
  for (const row of completionRows) {
    const set = byHabit.get(row.habitId) ?? new Set<string>();
    set.add(row.completedDate);
    byHabit.set(row.habitId, set);
  }
  return { habitRows, byHabit, todayIso, tz };
}

function toView(
  row: (typeof habitsTable.$inferSelect),
  doneDates: Set<string>,
  todayIso: string,
): HabitView {
  const schedule = parseSchedule(row.scheduleJson);
  const scheduledToday = isScheduledOn(schedule, todayIso);
  const doneCountToday = doneDates.has(todayIso) ? 1 : 0;
  const streak = computeStreak({
    completedDates: Array.from(doneDates),
    schedule,
    todayIso,
  });
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    presetKey: row.presetKey,
    schedule,
    scheduleLabelsFa: labelForSchedule(schedule),
    color: row.color,
    active: row.active,
    scheduledToday,
    doneCountToday,
    doneToday: doneCountToday > 0,
    streak,
    sortOrder: row.sortOrder,
  };
}

/** All active habits of the user with today's status and streaks. */
export async function listHabits(userId: string, timeZone?: string): Promise<HabitView[]> {
  const { habitRows, byHabit, todayIso } = await loadHabitData(userId, timeZone);
  return habitRows.map((row) =>
    toView(row, byHabit.get(row.id) ?? new Set(), todayIso),
  );
}

/** The preset catalog (so the UI can offer templates). */
export function listPresets() {
  return HABIT_PRESETS_FA.map((preset) => ({
    ...preset,
    scheduleLabelsFa: labelForSchedule(preset.schedule),
  }));
}

export interface CreateHabitInput {
  title?: unknown;
  description?: unknown;
  presetKey?: unknown;
  schedule?: unknown;
  color?: unknown;
}

/** Create a personal habit or one from a preset template. */
export async function createHabit(
  userId: string,
  input: CreateHabitInput,
): Promise<{ ok: true; habit: HabitView } | { ok: false; code: string; messageFa: string }> {
  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (title.length === 0 || title.length > 60) {
    return { ok: false, code: "VALIDATION_ERROR", messageFa: "عنوان عادت باید ۱ تا ۶۰ نویسه باشد." };
  }

  let preset: (typeof HABIT_PRESETS_FA)[number] | undefined;
  if (typeof input.presetKey === "string" && input.presetKey.length > 0) {
    preset = HABIT_PRESETS_FA.find((p) => p.key === input.presetKey);
    if (!preset) {
      return { ok: false, code: "VALIDATION_ERROR", messageFa: "بافت پیش‌تراش‌شده معتبر نیست." };
    }
  }

  const schedule = preset
    ? validateSchedule(preset.schedule)
    : validateSchedule(input.schedule);
  if (!schedule.valid) {
    return { ok: false, code: "VALIDATION_ERROR", messageFa: schedule.messageFa! };
  }

  const db = getDb();
  const existing = await db
    .select()
    .from(habitsTable)
    .where(eq(habitsTable.userId, userId))
    .limit(1000);
  if (existing.some((row) => row.title === title)) {
    return { ok: false, code: "DUPLICATE", messageFa: "این عنوان عادت قبلاً دارد." };
  }

  const id = crypto.randomUUID();
  await db.insert(habitsTable).values({
    id,
    userId,
    title,
    description:
      typeof input.description === "string" && input.description.trim().length > 0
        ? input.description.trim().slice(0, 120)
        : preset?.description ?? null,
    presetKey: preset?.key ?? null,
    scheduleJson: JSON.stringify(schedule.schedule),
    color: typeof input.color === "string" && input.color.trim().length > 0 ? input.color.trim() : preset?.color ?? null,
    sortOrder: existing.length,
  });

  const view = await listHabits(userId);
  const habit = view.find((h) => h.id === id);
  if (!habit) {
    return { ok: false, code: "NOT_FOUND", messageFa: "عادت ثبت نشد." };
  }
  return { ok: true, habit };
}

/**
 * Check off a habit for a day (default: today). Idempotent: re-checking
 * the same day is a gentle no-op, never an error and never a double row.
 */
export async function completeHabit(
  userId: string,
  habitId: string,
  input: { onDate?: unknown; timeZone?: string } = {},
): Promise<
  | {
      ok: true;
      alreadyDone: boolean;
      dateIso: string;
      habit: HabitView;
      summary: HabitsSummary;
    }
  | { ok: false; code: string; messageFa: string }
> {
  const db = getDb();
  const rows = await db
    .select()
    .from(habitsTable)
    .where(and(eq(habitsTable.id, habitId), eq(habitsTable.userId, userId)))
    .limit(1);
  const habit = rows[0];
  if (!habit) {
    return { ok: false, code: "NOT_FOUND", messageFa: "عادت یافت نشد." };
  }

  const tz = input.timeZone ?? (await loadUserTimeZone(userId));
  const todayIso = todayInTimeZone(tz);
  const rawDate = typeof input.onDate === "string" ? input.onDate.slice(0, 10) : todayIso;
  if (!isValidIsoDate(rawDate)) {
    return { ok: false, code: "VALIDATION_ERROR", messageFa: "تاریخ معتبر نیست." };
  }

  const schedule = parseSchedule(habit.scheduleJson);
  if (!isScheduledOn(schedule, rawDate)) {
    return { ok: false, code: "NOT_SCHEDULED", messageFa: HABIT_TONE_FA.notScheduledToday };
  }

  const existing = await db
    .select()
    .from(habitCompletions)
    .where(
      and(
        eq(habitCompletions.habitId, habitId),
        eq(habitCompletions.completedDate, rawDate),
      ),
    )
    .limit(1);
  const alreadyDone = existing.length > 0;
  if (!alreadyDone) {
    await db.insert(habitCompletions).values({
      id: crypto.randomUUID(),
      habitId,
      userId,
      completedDate: rawDate,
    });
  }

  const allHabits = await listHabits(userId, tz);
  const habitView = allHabits.find((h) => h.id === habitId)!;
  const summary = await getSummary(userId, tz);
  return { ok: true, alreadyDone, dateIso: rawDate, habit: habitView, summary };
}

async function loadUserTimeZone(userId: string): Promise<string> {
  const db = getDb();
  const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  return rows[0]?.timezone ?? "Asia/Tehran";
}

/** The gentle summary of today (never a pressure metric). */
export async function getSummary(userId: string, timeZone?: string): Promise<HabitsSummary> {
  const { habitRows, byHabit, todayIso } = await loadHabitData(userId, timeZone);
  const scheduledToday = habitRows.filter((row) => {
    const schedule = parseSchedule(row.scheduleJson);
    return isScheduledOn(schedule, todayIso);
  });
  const doneToday = scheduledToday.filter((row) => byHabit.get(row.id)?.has(todayIso)).length;
  const remainingToday = scheduledToday.length - doneToday;

  const total = habitRows.length;
  const messageFa =
    scheduledToday.length === 0
      ? "برای امروز هیچ عادت‌ی برنامه‌ریزی نشده. می‌توانی یک عادت جدید اضافه کن."
      : doneToday === scheduledToday.length
        ? HABIT_TONE_FA.completedToday
        : doneToday > 0
          ? `${doneToday} از ${scheduledToday.length} عادت امروز انجام شد — ادامهش بدور هم است.`
          : HABIT_TONE_FA.emptyToday;

  return { todayIso, total, doneToday, remainingToday, messageFa };
}

/** Delete a habit (ownership checked). */
export async function deleteHabit(
  userId: string,
  habitId: string,
): Promise<{ ok: true } | { ok: false; code: string; messageFa: string }> {
  const db = getDb();
  const rows = await db
    .select()
    .from(habitsTable)
    .where(and(eq(habitsTable.id, habitId), eq(habitsTable.userId, userId)))
    .limit(1);
  if (rows.length === 0) {
    return { ok: false, code: "NOT_FOUND", messageFa: "عادت یافت نشد." };
  }
  await db.delete(habitCompletions).where(eq(habitCompletions.habitId, habitId));
  await db.delete(habitsTable).where(eq(habitsTable.id, habitId));
  return { ok: true };
}
