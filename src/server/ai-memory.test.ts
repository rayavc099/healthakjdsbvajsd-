/**
 * P4-T05 — the user's allowed AI memory service (real SQLite database).
 *
 * Ownership is the core promise: another user's entries are invisible on
 * every read and write, and derived suggestions are computed from the
 * user's OWN recorded data only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { and, eq } from "drizzle-orm";
import * as schema from "@/data/schema";
import { randomUUID } from "node:crypto";
import {
  addMemoryEntry,
  deleteMemoryEntry,
  deriveMemorySuggestions,
  listMemory,
  updateMemoryEntry,
} from "./ai-memory";

const dbPath = path.join(os.tmpdir(), `health-p4t05-memory-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

const USER = "user_p4t05_memory";
const OTHER = "user_p4t05_memory_other";

let sqlite: Database.Database;
let db: ReturnType<typeof drizzle<typeof schema>>;

beforeAll(async () => {
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  migrate(drizzle(sqlite, { schema }), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  db = drizzle(sqlite, { schema });
  await db.insert(schema.users).values([
    { id: USER, phone: "+989120000501", timezone: "Asia/Tehran", locale: "fa" },
    { id: OTHER, phone: "+989120000502", timezone: "Asia/Tehran", locale: "fa" },
  ]);
});

afterAll(() => {
  try {
    sqlite.close();
    fs.rmSync(dbPath, { force: true });
  } catch {
    // ignore cleanup failures
  }
});

describe("P4-T05 memory service", () => {
  it("adds, lists, edits and deletes a manual entry", async () => {
    const added = await addMemoryEntry({
      userId: USER,
      kind: "preference",
      title: "کم‌چرب",
      content: "دوست دارم غذای کم‌چرب بخورم.",
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.value.source).toBe("manual");
    expect(added.value.kindLabelFa).toBe("ترجیحات");

    const listed = await listMemory(USER);
    expect(listed.length).toBeGreaterThan(0);
    expect(listed.some((e) => e.id === added.value.id)).toBe(true);

    const updated = await updateMemoryEntry({
      userId: USER,
      entryId: added.value.id,
      title: "کم‌چرب و پروتئین‌بالای",
    });
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(updated.value.title).toBe("کم‌چرب و پروتئین‌بالای");

    const deleted = await deleteMemoryEntry(USER, added.value.id);
    expect(deleted.ok).toBe(true);
    const after = await listMemory(USER);
    expect(after.some((e) => e.id === added.value.id)).toBe(false);
  });

  it("refuses an empty title", async () => {
    const result = await addMemoryEntry({ userId: USER, kind: "goal", title: "   " });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("VALIDATION_ERROR");
  });

  it("keeps entries isolated between users", async () => {
    const added = await addMemoryEntry({
      userId: USER,
      kind: "feedback",
      title: "کمی كربوهیدرات",
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;

    // The other user cannot see, edit or delete it.
    const otherList = await listMemory(OTHER);
    expect(otherList.some((e) => e.id === added.value.id)).toBe(false);

    const edit = await updateMemoryEntry({
      userId: OTHER,
      entryId: added.value.id,
      title: "تغییر نایاب",
    });
    expect(edit.ok).toBe(false);
    if (edit.ok) return;
    expect(edit.code).toBe("NOT_FOUND");

    const del = await deleteMemoryEntry(OTHER, added.value.id);
    expect(del.ok).toBe(false);
    if (del.ok) return;
    expect(del.code).toBe("NOT_FOUND");

    // The owner's entry survived.
    const mine = await listMemory(USER);
    expect(mine.some((e) => e.id === added.value.id)).toBe(true);
  });

  it("derives frequent-food and meal-time suggestions from the user's own data", async () => {
    // A user-owned food + meal logs.
    const foodId = `food_${randomUUID()}`;
    await db.insert(schema.foodItems).values({
      id: foodId,
      nameFa: "شیر درشت",
      nameEn: "whole milk",
      searchKey: "شیردرشتی",
      category: "dairy",
      preparationMethod: "raw",
      verificationStatus: "user_created",
      ownerUserId: USER,
      visibility: "user_private",
    });
    const mealLogId = randomUUID();
    await db.insert(schema.mealLogs).values({
      id: mealLogId,
      userId: USER,
      mealType: "breakfast",
      loggedAt: new Date(),
      source: "manual",
    });
    await db.insert(schema.mealLogItems).values({
      id: randomUUID(),
      mealLogId,
      foodItemId: foodId,
      quantity: 1,
      unit: "glass",
      amountGrams: 250,
      kcalSnapshot: 150,
    });

    const suggestions = await deriveMemorySuggestions(USER);
    const favorite = suggestions.find((s) => s.kind === "favorite_food");
    expect(favorite?.title).toBe("شیر درشت");
    expect(favorite?.count).toBeGreaterThan(0);

    // Another user's data never leaks into the suggestions.
    const otherSuggestions = await deriveMemorySuggestions(OTHER);
    expect(otherSuggestions.some((s) => s.title === "شیر درشت")).toBe(false);
  });

  it("accepting a suggestion copies it as a manual entry", async () => {
    const suggestion = {
      kind: "favorite_food" as const,
      title: "عدس‌پلو",
      content: "۵ بار در هفته.",
      count: 5,
    };
    const result = await addMemoryEntry({
      userId: USER,
      kind: suggestion.kind,
      title: suggestion.title,
      content: suggestion.content,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.source).toBe("manual");
    const [row] = await db
      .select()
      .from(schema.aiMemoryEntries)
      .where(and(eq(schema.aiMemoryEntries.id, result.value.id), eq(schema.aiMemoryEntries.userId, USER)));
    expect(row?.title).toBe("عدس‌پلو");
  });
});
