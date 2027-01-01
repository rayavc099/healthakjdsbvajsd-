/**
 * P5-T01 — habit service integration tests on a real SQLite database.
 * Covers presets + personal habits, the idempotent daily check-off, the
 * honest streak, the gentle summary, and ownership checks.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "@/data/schema";

const dbPath = path.join(os.tmpdir(), `health-p5t01-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

type HabitsModule = typeof import("./habits-service");
let service: HabitsModule;
let sqlite: Database.Database;

const USER = "user_p5t01";
const OTHER = "user_p5t01_other";

beforeAll(async () => {
  delete (globalThis as unknown as { __db?: unknown }).__db;
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  migrate(drizzle(sqlite, { schema }), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  const db = drizzle(sqlite, { schema });
  await db.insert(schema.users).values([
    { id: USER, timezone: "Asia/Tehran", locale: "fa" },
    { id: OTHER, timezone: "Asia/Tehran", locale: "fa" },
  ]);
  service = await import("./habits-service");
});

afterAll(() => {
  sqlite.close();
  for (const suffix of ["", "-wal", "-shm"]) {
    try {
      fs.rmSync(dbPath + suffix);
    } catch {
      /* ignore */
    }
  }
});

describe("createHabit (P5-T01)", () => {
  it("creates a personal habit with a validated schedule", async () => {
    const result = await service.createHabit(USER, {
      title: "صبحانه خوردن",
      schedule: [0, 1, 2, 3, 4, 5, 6],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.habit.title).toBe("صبحانه خوردن");
    expect(result.habit.presetKey).toBeNull();
    expect(result.habit.schedule).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(result.habit.scheduleLabelsFa).toHaveLength(7);
  });

  it("fills preset habits from the catalog", async () => {
    const result = await service.createHabit(USER, { title: "تمرین معمولی", presetKey: "exercise" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.habit.presetKey).toBe("exercise");
    expect(result.habit.description).toContain("حرکت");
    expect(result.habit.color).toBeTruthy();
  });

  it("rejects a duplicate title, an empty title and a bad schedule", async () => {
    const dup = await service.createHabit(USER, { title: "صبحانه خوردن", schedule: [0] });
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.code).toBe("DUPLICATE");

    const empty = await service.createHabit(USER, { title: "   ", schedule: [0] });
    expect(empty.ok).toBe(false);

    const bad = await service.createHabit(USER, { title: "عادت بد", schedule: [9] });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.messageFa).toContain("۰");
  });

  it("rejects an unknown preset", async () => {
    const result = await service.createHabit(USER, { title: "رمانتیک", presetKey: "nope" });
    expect(result.ok).toBe(false);
  });
});

describe("completeHabit + streak (P5-T01)", () => {
  async function makeDailyHabit(userId: string, title: string) {
    const created = await service.createHabit(userId, { title, schedule: [0, 1, 2, 3, 4, 5, 6] });
    if (!created.ok) throw new Error("setup failed");
    return created.habit;
  }

  it("checks off today and counts the streak across consecutive days", async () => {
    const habit = await makeDailyHabit(USER, "آب‌نوشی");
    const summary = await service.getSummary(USER);
    const today = summary.todayIso;

    const first = await service.completeHabit(USER, habit.id, { onDate: today });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.alreadyDone).toBe(false);
    expect(first.habit.doneToday).toBe(true);
    expect(first.habit.streak).toBe(1);
    expect(first.summary.doneToday).toBeGreaterThan(0);

    // The same day again is a gentle no-op, not a second row.
    const again = await service.completeHabit(USER, habit.id, { onDate: today });
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.alreadyDone).toBe(true);
    expect(again.habit.streak).toBe(1);

    // Two more days back → streak 3.
    const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 24 * 3600 * 1000)
      .toISOString()
      .slice(0, 10);
    const twoDays = new Date(Date.parse(`${today}T00:00:00Z`) - 2 * 24 * 3600 * 1000)
      .toISOString()
      .slice(0, 10);
    await service.completeHabit(USER, habit.id, { onDate: twoDays });
    await service.completeHabit(USER, habit.id, { onDate: yesterday });
    const listed = await service.listHabits(USER);
    const fresh = listed.find((h) => h.id === habit.id)!;
    expect(fresh.streak).toBe(3);
  });

  it("refuses to check off a day the habit is not scheduled for", async () => {
    const today = (await service.getSummary(USER)).todayIso;
    // Schedule every day EXCEPT today's weekday — completing today must be
    // refused gently (NOT_SCHEDULED), never silently accepted.
    const dayIndex = (new Date(`${today}T00:00:00Z`).getUTCDay() + 1) % 7;
    const schedule = [0, 1, 2, 3, 4, 5, 6].filter((d) => d !== dayIndex);
    const habit = await service.createHabit(USER, { title: "روزی غيرامروز", schedule });
    expect(habit.ok).toBe(true);
    if (!habit.ok) return;

    const result = await service.completeHabit(USER, habit.habit.id, { onDate: today });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("NOT_SCHEDULED");
      expect(result.messageFa.length).toBeGreaterThan(0);
    }
  });

  it("does not let another user touch a habit", async () => {
    const habit = await makeDailyHabit(USER, "خصوصی من");
    const result = await service.completeHabit(OTHER, habit.id, {});
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("NOT_FOUND");

    const deleted = await service.deleteHabit(OTHER, habit.id);
    expect(deleted.ok).toBe(false);
  });
});

describe("listHabits + summary + delete (P5-T01)", () => {
  it("lists habits with today's status and the preset catalog", async () => {
    const habits = await service.listHabits(USER);
    expect(habits.length).toBeGreaterThan(0);
    for (const habit of habits) {
      expect(habit).toHaveProperty("scheduledToday");
      expect(habit).toHaveProperty("doneToday");
      expect(habit).toHaveProperty("streak");
    }
    const presets = service.listPresets();
    expect(presets.length).toBeGreaterThanOrEqual(5);
    expect(presets.some((p) => p.key === "exercise")).toBe(true);
  });

  it("summarizes today without any punitive wording", async () => {
    const summary = await service.getSummary(USER);
    expect(summary.total).toBeGreaterThan(0);
    expect(summary.doneToday + summary.remainingToday).toBeLessThanOrEqual(summary.total);
    expect(summary.messageFa.length).toBeGreaterThan(0);
    // Non-punitive: never scold, guilt or pressure words.
    for (const word of ["تنبیه", "پشیمانی", "تقصیر", "مقصر"]) {
      expect(summary.messageFa).not.toContain(word);
    }
  });

  it("deletes a habit and its completions", async () => {
    const habit = await service.createHabit(USER, { title: "حذف‌آزمایشی", schedule: [0] });
    expect(habit.ok).toBe(true);
    if (!habit.ok) return;
    await service.completeHabit(USER, habit.habit.id, {});
    const removed = await service.deleteHabit(USER, habit.habit.id);
    expect(removed.ok).toBe(true);
    const after = await service.listHabits(USER);
    expect(after.some((h) => h.id === habit.habit.id)).toBe(false);

    const again = await service.deleteHabit(USER, habit.habit.id);
    expect(again.ok).toBe(false);
  });
});
