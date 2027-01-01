/**
 * P4-T05 — the user's allowed AI memory (spec 9).
 *
 * The assistant's personalisation memory: favourite foods, frequent meals,
 * preferences, the current goal, feedback, usual meal times and adherence.
 * Every entry belongs to ONE user and is viewable / editable / deletable BY
 * that user — the memory never leaves the owner, and nothing is inferred
 * without the user's own data.
 *
 * Two kinds of entries:
 * - MANUAL — the user added them (or accepted a derived suggestion into
 *   their own memory).
 * - DERIVED — computed from the user's own recorded data (frequent foods
 *   from meal history, usual meal times). Derived entries are suggestions
 *   the user can see; they become memory only when the user accepts them.
 *
 * Rules:
 * - Ownership is enforced on every read and write (another user's entry is
 *   invisible — 404, never existence).
 * - No entry is ever deleted implicitly; the user decides.
 */
import { randomUUID } from "node:crypto";
import { and, desc, eq, gte, sql } from "drizzle-orm";
import { getDb } from "@/data/db";
import { aiMemoryEntries, foodItems, mealLogItems, mealLogs } from "@/data/schema";

export type MemoryKind =
  | "favorite_food"
  | "frequent_meal"
  | "preference"
  | "goal"
  | "feedback"
  | "meal_time"
  | "adherence";

export const MEMORY_KINDS: MemoryKind[] = [
  "favorite_food",
  "frequent_meal",
  "preference",
  "goal",
  "feedback",
  "meal_time",
  "adherence",
];

const KIND_LABELS: Record<MemoryKind, string> = {
  favorite_food: "غذاهای علاقه",
  frequent_meal: "وعده‌های پرتکرار",
  preference: "ترجیحات",
  goal: "هدف",
  feedback: "بازخورد",
  meal_time: "زمان‌های معمول غذا",
  adherence: "پایبندی",
};

export function isMemoryKind(value: string): value is MemoryKind {
  return (MEMORY_KINDS as string[]).includes(value);
}

export interface MemoryEntryView {
  id: string;
  kind: MemoryKind;
  kindLabelFa: string;
  title: string;
  content: string | null;
  source: "manual" | "derived";
  createdAt: string;
  updatedAt: string;
}

function toView(row: typeof aiMemoryEntries.$inferSelect): MemoryEntryView {
  return {
    id: row.id,
    kind: row.kind as MemoryKind,
    kindLabelFa: KIND_LABELS[row.kind as MemoryKind] ?? row.kind,
    title: row.title,
    content: row.content,
    source: row.source === "derived" ? "derived" : "manual",
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export type MemoryResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; messageFa: string };

/* ------------------------------------------------------------- listing */

/** All memory entries of the user, newest first. Ownership enforced. */
export async function listMemory(userId: string): Promise<MemoryEntryView[]> {
  const db = getDb();
  const rows = await db
    .select()
    .from(aiMemoryEntries)
    .where(eq(aiMemoryEntries.userId, userId))
    .orderBy(desc(aiMemoryEntries.createdAt));
  return rows.map(toView);
}

/* -------------------------------------------------------------- writing */

/** Add a manual memory entry for the user. */
export async function addMemoryEntry(input: {
  userId: string;
  kind: MemoryKind;
  title: string;
  content?: string | null;
}): Promise<MemoryResult<MemoryEntryView>> {
  const title = input.title.trim();
  if (!title) {
    return { ok: false, code: "VALIDATION_ERROR", messageFa: "عنوانِ یادداشت الزامی است." };
  }
  if (!isMemoryKind(input.kind)) {
    return { ok: false, code: "VALIDATION_ERROR", messageFa: "نوعِ حافظه نامعتبر است." };
  }
  const db = getDb();
  const id = randomUUID();
  await db.insert(aiMemoryEntries).values({
    id,
    userId: input.userId,
    kind: input.kind,
    title,
    content: input.content ?? null,
    source: "manual",
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  return { ok: true, value: { id, kind: input.kind, kindLabelFa: KIND_LABELS[input.kind], title, content: input.content ?? null, source: "manual", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } };
}

/** Edit a manual memory entry. Derived entries can be accepted into memory. */
export async function updateMemoryEntry(input: {
  userId: string;
  entryId: string;
  kind?: MemoryKind;
  title?: string;
  content?: string | null;
}): Promise<MemoryResult<MemoryEntryView>> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(aiMemoryEntries)
    .where(and(eq(aiMemoryEntries.id, input.entryId), eq(aiMemoryEntries.userId, input.userId)))
    .limit(1);
  if (!row) {
    return { ok: false, code: "NOT_FOUND", messageFa: "این یادداشت پیدا نشد." };
  }
  const title = input.title?.trim() || row.title;
  if (!title) {
    return { ok: false, code: "VALIDATION_ERROR", messageFa: "عنوانِ یادداشت الزامی است." };
  }
  if (input.kind && !isMemoryKind(input.kind)) {
    return { ok: false, code: "VALIDATION_ERROR", messageFa: "نوعِ حافظه نامعتبر است." };
  }
  await db
    .update(aiMemoryEntries)
    .set({
      title,
      content: input.content !== undefined ? input.content : row.content,
      kind: input.kind ?? row.kind,
      // A derived suggestion becomes the user's own memory once edited.
      source: "manual",
      updatedAt: new Date(),
    })
    .where(eq(aiMemoryEntries.id, row.id));
  return {
    ok: true,
    value: {
      id: row.id,
      kind: (input.kind ?? row.kind) as MemoryKind,
      kindLabelFa: KIND_LABELS[(input.kind ?? row.kind) as MemoryKind],
      title,
      content: input.content !== undefined ? input.content : row.content,
      source: "manual",
      createdAt: row.createdAt.toISOString(),
      updatedAt: new Date().toISOString(),
    },
  };
}

/** Delete a memory entry. Ownership enforced. */
export async function deleteMemoryEntry(
  userId: string,
  entryId: string,
): Promise<MemoryResult<{ id: string }>> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(aiMemoryEntries)
    .where(and(eq(aiMemoryEntries.id, entryId), eq(aiMemoryEntries.userId, userId)))
    .limit(1);
  if (!row) {
    return { ok: false, code: "NOT_FOUND", messageFa: "این یادداشت پیدا نشد." };
  }
  await db.delete(aiMemoryEntries).where(eq(aiMemoryEntries.id, row.id));
  return { ok: true, value: { id: row.id } };
}

/* ---------------------------------------------------- derived suggestions */

export interface DerivedSuggestion {
  kind: MemoryKind;
  title: string;
  content: string | null;
  /** How many recorded events support the suggestion (for the UI). */
  count: number;
}

/**
 * Derive suggestions from the user's OWN recorded data: the most frequent
 * foods in their meal history and their usual meal times. These are
 * computed, not stored — they are shown as suggestions the user can accept
 * into their memory (which copies them as a manual entry).
 */
export async function deriveMemorySuggestions(
  userId: string,
  limit = 5,
): Promise<DerivedSuggestion[]> {
  const db = getDb();
  const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000); // last 90 days

  // 1. Frequent foods: the foods the user has logged most.
  const foodRows = await db
    .select({
      foodItemId: mealLogItems.foodItemId,
      nameFa: sql<string>`coalesce(${mealLogItems.customNameFa}, ${foodItems.nameFa})`,
      count: sql<number>`count(*)`,
    })
    .from(mealLogItems)
    .innerJoin(mealLogs, eq(mealLogs.id, mealLogItems.mealLogId))
    .innerJoin(foodItems, eq(foodItems.id, mealLogItems.foodItemId))
    .where(and(eq(mealLogs.userId, userId), gte(mealLogs.loggedAt, since)))
    .groupBy(mealLogItems.foodItemId)
    .orderBy(sql`count(*) DESC`)
    .limit(limit);

  const suggestions: DerivedSuggestion[] = [];
  for (const row of foodRows) {
    const name = (row.nameFa ?? "").trim();
    if (!name || !row.foodItemId) continue;
    suggestions.push({
      kind: "favorite_food",
      title: name,
      content: `در ۹۰ روز اخیر ${row.count} بار در وعده‌های شما ثبت شده است.`,
      count: row.count,
    });
  }

  // 2. Usual meal times: the hours the user usually logs meals.
  const timeRows = await db
    .select({
      mealType: mealLogs.mealType,
      hour: sql<number>`cast(strftime('%H', datetime(${mealLogs.loggedAt} / 1000, 'unixepoch')) as integer)`,
      count: sql<number>`count(*)`,
    })
    .from(mealLogs)
    .where(and(eq(mealLogs.userId, userId), gte(mealLogs.loggedAt, since)))
    .groupBy(mealLogs.mealType, sql`cast(strftime('%H', datetime(${mealLogs.loggedAt} / 1000, 'unixepoch')) as integer)`)
    .orderBy(sql`count(*) DESC`)
    .limit(8);

  const mealTypeLabels: Record<string, string> = {
    breakfast: "صبحانه",
    lunch: "ناهار",
    dinner: "شام",
    morning_snack: "میان‌وعده صبح",
    afternoon_snack: "میان‌وعده عصر",
    other: "وعده دیگر",
  };
  for (const row of timeRows) {
    if (!row.mealType) continue;
    suggestions.push({
      kind: "meal_time",
      title: mealTypeLabels[row.mealType] ?? row.mealType,
      content: `معمولاً در ساعت ${String(row.hour).padStart(2, "0")}:۰۰ ثبت می‌شود.`,
      count: row.count,
    });
  }

  return suggestions;
}

/**
 * Accept a derived suggestion into the user's own memory (a copy, so the
 * derived data can never silently overwrite the user's edits).
 */
export async function acceptSuggestion(
  userId: string,
  suggestion: DerivedSuggestion,
): Promise<MemoryResult<MemoryEntryView>> {
  return addMemoryEntry({
    userId,
    kind: suggestion.kind,
    title: suggestion.title,
    content: suggestion.content,
  });
}
