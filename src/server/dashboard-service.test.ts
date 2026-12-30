import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { and, eq } from "drizzle-orm";
import * as schema from "@/data/schema";

/**
 * Live dashboard tests (P1-T06).
 *
 * The dashboard is the product's main promise: the ring must show the user's
 * own goal (engine snapshot) minus what they actually logged. These tests
 * run against a real SQLite database so the arithmetic is verified end to end.
 */

const dbPath = path.join(os.tmpdir(), `health-t06-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

type DashboardModule = typeof import("./dashboard-service");
type MealModule = typeof import("./meal-service");
let dashboard: DashboardModule;
let meals: MealModule;
let sqlite: Database.Database;

const USER = "user_t06_test";
const TIMEZONE = "Asia/Tehran";

beforeAll(async () => {
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  migrate(drizzle(sqlite, { schema }), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  const db = drizzle(sqlite, { schema });

  const { SOURCES } = await import("@/data/seed-data");
  for (const s of SOURCES) await db.insert(schema.foodSources).values(s).onConflictDoNothing();
  const { seedFoods } = await import("@/data/food-seed-runner");
  await seedFoods(db);

  await db.insert(schema.users).values({ id: USER, timezone: TIMEZONE, locale: "fa" });

  // A profile + goal snapshot, exactly like onboarding stores them.
  await db.insert(schema.userProfiles).values({
    id: "profile_t06",
    userId: USER,
    sexForFormula: "male",
    birthDate: "1995-04-12",
    heightCm: 175,
    currentWeightKg: 75,
    activityLevel: "moderate",
    consentHealthDataAt: new Date(),
  });
  await db.insert(schema.userGoals).values({
    id: "goal_t06",
    userId: USER,
    goalType: "lose",
    activityLevel: "moderate",
    sessionsPerWeek: 3,
    estimatedBmr: 1700,
    estimatedTdee: 2550,
    goalKcal: 2050,
    formulaVersion: "v1",
    effectiveFrom: new Date(),
  });

  dashboard = await import("./dashboard-service");
  meals = await import("./meal-service");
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

describe("buildDashboard (P1-T06)", () => {
  it("starts at zero with the engine goal as the target", async () => {
    const data = await dashboard.buildDashboard(USER, TIMEZONE);
    expect(data.needsOnboarding).toBe(false);
    expect(data.goalKcal).toBe(2050);
    expect(data.consumedKcal).toBe(0);
    expect(data.remainingKcal).toBe(2050);
    expect(data.progress).toBe(0);
    expect(data.mealCount).toBe(0);
    expect(data.water.consumedMl).toBe(0);
    expect(data.water.goalMl).toBeGreaterThan(0);
  });

  it("adds the logged meals to the consumed total", async () => {
    await meals.createMeal(USER, {
      mealType: "lunch",
      items: [{ foodItemId: "food_chelo_white", quantity: 200, unit: "g" }],
    });
    const data = await dashboard.buildDashboard(USER, TIMEZONE);
    // 155 kcal / 100 g → 310 kcal for 200 g
    expect(data.consumedKcal).toBeCloseTo(310, 0);
    expect(data.remainingKcal).toBeCloseTo(2050 - 310, 0);
    expect(data.progress).toBeCloseTo(310 / 2050, 4);
    expect(data.mealCount).toBe(1);
  });

  it("counts the macros of the logged meals", async () => {
    const data = await dashboard.buildDashboard(USER, TIMEZONE);
    expect(data.consumedMacros.proteinG).toBeCloseTo(5.8, 1); // 2.9 g / 100 g
    expect(data.consumedMacros.carbsG).toBeCloseTo(64, 0); // 32 g / 100 g
    expect(data.consumedMacros.fatG).toBeCloseTo(1.6, 1); // 0.8 g / 100 g
  });

  it("keeps the macro targets from the engine snapshot", async () => {
    const data = await dashboard.buildDashboard(USER, TIMEZONE);
    expect(data.macrosTarget.proteinG).toBeGreaterThan(0);
    expect(data.macrosTarget.carbsG).toBeGreaterThan(0);
    expect(data.macrosTarget.fatG).toBeGreaterThan(0);
  });

  it("reports a negative remainder when the user goes over the goal", async () => {
    const data = await dashboard.buildDashboard(USER, TIMEZONE);
    expect(data.remainingKcal).toBeLessThan(data.goalKcal);
  });

  it("asks for onboarding when there is no goal yet", async () => {
    const fresh = "user_t06_no_goal";
    await drizzle(sqlite, { schema })
      .insert(schema.users)
      .values({ id: fresh, timezone: TIMEZONE, locale: "fa" });
    const data = await dashboard.buildDashboard(fresh, TIMEZONE);
    expect(data.needsOnboarding).toBe(true);
    expect(data.goalKcal).toBe(0);
  });
});

describe("water logging (P1-T06 one-tap)", () => {
  it("adds a glass and updates the tally", async () => {
    const before = await dashboard.buildDashboard(USER, TIMEZONE);
    const entry = await dashboard.logWater(USER, 250);
    expect(entry.amountMl).toBe(250);
    const after = await dashboard.buildDashboard(USER, TIMEZONE);
    expect(after.water.consumedMl).toBe(before.water.consumedMl + 250);
    expect(after.water.entries.length).toBe(before.water.entries.length + 1);
  });

  it("removes a water entry again", async () => {
    const entry = await dashboard.logWater(USER, 250);
    const removed = await dashboard.deleteWater(USER, entry.id);
    expect(removed).toBe(true);
    const data = await dashboard.buildDashboard(USER, TIMEZONE);
    expect(data.water.entries.some((e) => e.id === entry.id)).toBe(false);
  });

  it("does not let one user delete another user's water entry", async () => {
    const other = "user_t06_other";
    await drizzle(sqlite, { schema })
      .insert(schema.users)
      .values({ id: other, timezone: TIMEZONE, locale: "fa" });
    const entry = await dashboard.logWater(USER, 250);
    const removed = await dashboard.deleteWater(other, entry.id);
    expect(removed).toBe(false);
  });
});

describe("day boundary follows the user's timezone", () => {
  it("counts meals logged late at night into the Tehran day", async () => {
    const db = drizzle(sqlite, { schema });
    const user = "user_t06_tz";
    await db.insert(schema.users).values({ id: user, timezone: TIMEZONE, locale: "fa" });
    // 2026-12-27 01:30 Tehran = 2026-12-26 22:00 UTC → the 27th in Tehran, the 26th in UTC.
    await meals.createMeal(user, {
      mealType: "dinner",
      loggedAt: "2026-12-26T22:00:00.000Z",
      items: [{ foodItemId: "food_chelo_white", quantity: 100, unit: "g" }],
    });
    const tehran = await dashboard.buildDashboard(user, TIMEZONE, new Date("2026-12-27T12:00:00.000Z"));
    expect(tehran.mealCount).toBe(1);
    const utc = await dashboard.buildDashboard(user, "UTC", new Date("2026-12-27T12:00:00.000Z"));
    expect(utc.mealCount).toBe(0);
  });
});
