/**
 * P5-T02 — report aggregation tests on a real SQLite database.
 *
 * The product promise: every figure is a sum/count of the user's own
 * logged rows, and the Smart Coach text is a deterministic template that
 * references exactly those numbers (never free AI prose, never invented
 * figures, never a precise weight promise).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "@/data/schema";

const dbPath = path.join(os.tmpdir(), `health-p5t02-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

type ReportsModule = typeof import("./reports-service");
let service: ReportsModule;
let sqlite: Database.Database;
let db: ReturnType<typeof drizzle<typeof schema>>;

const USER = "user_p5t02";

const day = (iso: string) => Date.parse(`${iso}T00:00:00.000Z`);

beforeAll(async () => {
  delete (globalThis as unknown as { __db?: unknown }).__db;
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  migrate(drizzle(sqlite, { schema }), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  db = drizzle(sqlite, { schema });

  await db.insert(schema.users).values([{ id: USER, timezone: "Asia/Tehran", locale: "fa" }]);
  await db.insert(schema.userProfiles).values({
    id: "profile_p5t02",
    userId: USER,
    sexForFormula: "male",
    birthDate: "1995-04-12",
    heightCm: 175,
    currentWeightKg: 75,
    activityLevel: "light",
    consentHealthDataAt: new Date(),
  });
  await db.insert(schema.userGoals).values({
    id: "goal_p5t02",
    userId: USER,
    goalType: "maintain",
    activityLevel: "light",
    sessionsPerWeek: 3,
    estimatedBmr: 1600,
    estimatedTdee: 2200,
    goalKcal: 2200,
    formulaVersion: "v1",
    effectiveFrom: new Date(day("2026-11-01")),
  });
  await db.insert(schema.habits).values({
    id: "habit_p5t02",
    userId: USER,
    title: "آب نوشیدن",
    presetKey: "water",
    scheduleJson: "[0,1,2,3,4,5,6]",
    sortOrder: 0,
  });

  // Two meals (500 kcal each) on 26 and 27 Dec.
  for (const [date, kcal] of [["2026-12-26", 500], ["2026-12-27", 500]] as const) {
    const mealId = `meal_${date}`;
    await db.insert(schema.mealLogs).values({
      id: mealId,
      userId: USER,
      mealType: "lunch",
      loggedAt: new Date(day(date)),
      source: "manual",
    });
    await db.insert(schema.mealLogItems).values({
      id: `${mealId}__item_0`,
      mealLogId: mealId,
      quantity: 200,
      unit: "g",
      amountGrams: 200,
      kcalSnapshot: kcal,
      proteinGSnapshot: 30,
      carbsGSnapshot: 60,
      fatGSnapshot: 15,
      fiberGSnapshot: 5,
    });
  }

  // Water: 500 ml on each of the two days.
  await db.insert(schema.waterLogs).values([
    { id: "water_1", userId: USER, amountMl: 500, beverageType: "water", loggedAt: new Date(day("2026-12-26")) },
    { id: "water_2", userId: USER, amountMl: 500, beverageType: "water", loggedAt: new Date(day("2026-12-27")) },
    { id: "water_tea", userId: USER, amountMl: 300, beverageType: "tea", loggedAt: new Date(day("2026-12-27")) },
  ]);

  // One completed workout session (30 min) on 27 Dec.
  await db.insert(schema.workoutSessions).values({
    id: "workout_1",
    userId: USER,
    titleFa: "تمرین ۳۰ دقیقه‌ای",
    startedAt: new Date(day("2026-12-27")),
    endedAt: new Date(day("2026-12-27") + 30 * 60000),
    completed: true,
  });

  // Two weigh-ins in the week (74.5 on 26 Dec, 74.3 on 27 Dec).
  await db.insert(schema.weightLogs).values([
    { id: "w_1", userId: USER, weightKg: 74.5, measuredAt: new Date(day("2026-12-26")), source: "manual" },
    { id: "w_2", userId: USER, weightKg: 74.3, measuredAt: new Date(day("2026-12-27")), source: "manual" },
  ]);

  // One habit completion on 27 Dec.
  await db.insert(schema.habitCompletions).values({
    id: "comp_1",
    habitId: "habit_p5t02",
    userId: USER,
    completedDate: "2026-12-27",
  });

  service = await import("./reports-service");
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

describe("daily report (P5-T02)", () => {
  it("sums the day's logged data", async () => {
    const report = await service.getDailyReport(USER, "2026-12-27", "Asia/Tehran");
    expect(report).not.toBeNull();
    const r = report!;
    expect(r.period).toBe("daily");
    expect(r.kcal).toBe(500);
    expect(r.macros).toEqual({ proteinG: 30, carbsG: 60, fatG: 15, fiberG: 5 });
    expect(r.mealCount).toBe(1);
    expect(r.water.consumedMl).toBe(500); // tea does not count toward water
    expect(r.workouts).toEqual({ sessions: 1, minutes: 30 });
    expect(r.weight.entries).toBe(1);
    expect(r.habits.done).toBe(1);
  });

  it("returns null for an invalid date", async () => {
    expect(await service.getDailyReport(USER, "nope", "Asia/Tehran")).toBeNull();
  });
});

describe("weekly report + Smart Coach (P5-T02)", () => {
  it("aggregates the Saturday-start week and anchors the text to the data", async () => {
    const report = await service.getWeeklyReport(USER, "2026-12-27", "Asia/Tehran");
    expect(report).not.toBeNull();
    const w = report!;
    expect(w.period).toBe("weekly");
    expect(w.weekStart).toBe("2026-12-26"); // Saturday of the Iranian week
    expect(w.weekEnd).toBe("2027-01-01"); // Friday, seven days later
    expect(w.days).toBe(7);
    expect(w.kcal).toBe(1000);
    expect(w.avgKcalPerDay).toBe(Math.round(1000 / 7));
    expect(w.goalKcal).toBe(2200);
    expect(w.workouts).toEqual({ sessions: 1, minutes: 30 });
    expect(w.weight.entries).toBe(2);
    expect(w.weight.firstWeightKg).toBe(74.5);
    expect(w.weight.lastWeightKg).toBe(74.3);
    expect(w.weight.changeKg).toBe(-0.2);
    expect(w.habits.completions).toBe(1);
    expect(w.habits.scheduledDays).toBe(7);

    // The Smart Coach text is grounded: it cites the computed average, and
    // carries the honesty note about no precise prediction.
    expect(w.smartCoach.titleFa).toContain("Smart Coach");
    const joined = w.smartCoach.sectionsFa.join(" ");
    expect(joined).toContain(String(w.avgKcalPerDay));
    expect(joined).toContain(String(w.goalKcal));
    expect(w.smartCoach.noteFa).toContain("پیش‌بینی");
  });

  it("produces the same text for the same input (deterministic template)", () => {
    const input = {
      avgKcalPerDay: 2200,
      goalKcal: 2200,
      waterMl: 17500,
      waterGoalMl: 2500,
      workoutSessions: 3,
      workoutMinutes: 180,
      habitRate: 1,
      weekStart: "2026-12-26",
    };
    const a = service.buildSmartCoachWeekly(input);
    const b = service.buildSmartCoachWeekly({ ...input });
    expect(a).toEqual(b);
    expect(a.sectionsFa[0]).toContain("چه کار خوبی کردی");
  });

  it("stays honest with an empty week", () => {
    const coach = service.buildSmartCoachWeekly({
      avgKcalPerDay: 0,
      goalKcal: 0,
      waterMl: 0,
      waterGoalMl: 0,
      workoutSessions: 0,
      workoutMinutes: 0,
      habitRate: null,
      weekStart: "2026-12-26",
    });
    const joined = coach.sectionsFa.join(" ");
    expect(joined).toContain("هنوز داده کافی");
    expect(joined).toContain("هدف کالری");
  });
});

describe("monthly report (P5-T02)", () => {
  it("covers the whole calendar month", async () => {
    const report = await service.getMonthlyReport(USER, "2026-12-27", "Asia/Tehran");
    expect(report).not.toBeNull();
    const m = report!;
    expect(m.period).toBe("monthly");
    expect(m.monthStart).toBe("2026-12-01");
    expect(m.days).toBe(31);
    expect(m.kcal).toBe(1000);
    expect(m.avgKcalPerDay).toBe(Math.round(1000 / 31));
    expect(m.water.consumedMl).toBe(1000);
  });

  it("handles a 28-day February", async () => {
    const report = await service.getMonthlyReport(USER, "2026-02-10", "Asia/Tehran");
    expect(report).not.toBeNull();
    expect(report!.monthStart).toBe("2026-02-01");
    expect(report!.days).toBe(28);
  });
});
