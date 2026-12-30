import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "@/data/schema";

/**
 * Water service integration tests (P1-T07).
 * The goal is an adjustable general guide (spec 7) — the tests pin that the
 * manual goal wins, that only water counts toward it, and that the weekly
 * history is a real seven-day window.
 */

const dbPath = path.join(os.tmpdir(), `health-t07-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

type WaterModule = typeof import("./water-service");
type DashboardModule = typeof import("./dashboard-service");
let water: WaterModule;
let dashboard: DashboardModule;
let sqlite: Database.Database;

const USER = "user_t07_test";
const TIMEZONE = "Asia/Tehran";
/**
 * The weekly-history assertions below are anchored to a fixed "now" so the
 * suite does not depend on the wall clock: every drink is logged with an
 * explicit timestamp on 2026-12-27 (Tehran) and every overview is read with
 * the same reference instant.
 */
const NOW = new Date("2026-12-27T12:00:00.000Z");
const AT_0630 = new Date("2026-12-27T06:30:00.000Z");
const AT_0730 = new Date("2026-12-27T07:30:00.000Z");
const AT_0800 = new Date("2026-12-27T08:00:00.000Z");

beforeAll(async () => {
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  migrate(drizzle(sqlite, { schema }), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  const db = drizzle(sqlite, { schema });

  await db.insert(schema.users).values({ id: USER, timezone: TIMEZONE, locale: "fa" });
  await db.insert(schema.userProfiles).values({
    id: "profile_t07",
    userId: USER,
    sexForFormula: "male",
    birthDate: "1995-04-12",
    heightCm: 175,
    currentWeightKg: 75,
    activityLevel: "moderate",
    consentHealthDataAt: new Date(),
  });

  water = await import("./water-service");
  dashboard = await import("./dashboard-service");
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

describe("water preferences (P1-T07)", () => {
  it("starts with the engine estimate and no manual goal", async () => {
    const overview = await water.getWaterOverview(USER, TIMEZONE);
    expect(overview.goalIsManual).toBe(false);
    expect(overview.goalMl).toBe(3050); // estimateWaterMl(75, moderate)
    expect(overview.engineEstimateMl).toBe(3050);
    expect(overview.glassMl).toBe(250);
  });

  it("lets the user set a manual goal that replaces the estimate", async () => {
    const saved = await water.setWaterPreferences(USER, { goalMl: 2000, glassMl: 400 });
    expect(saved.ok).toBe(true);
    const overview = await water.getWaterOverview(USER, TIMEZONE);
    expect(overview.goalIsManual).toBe(true);
    expect(overview.goalMl).toBe(2000);
    expect(overview.engineEstimateMl).toBe(3050);
    expect(overview.glassMl).toBe(400);
  });

  it("rejects an invalid goal with a Persian message", async () => {
    const saved = await water.setWaterPreferences(USER, { goalMl: 10 });
    expect(saved.ok).toBe(false);
    if (saved.ok) return;
    expect(saved.issues[0].messageFa).toContain("هدف آب");
  });

  it("goes back to the engine estimate when the manual goal is cleared", async () => {
    await water.setWaterPreferences(USER, { goalMl: null });
    const overview = await water.getWaterOverview(USER, TIMEZONE);
    expect(overview.goalIsManual).toBe(false);
    expect(overview.goalMl).toBe(3050);
  });

  it("stores the reminder settings", async () => {
    await water.setWaterPreferences(USER, {
      reminderEnabled: true,
      reminderStartHour: 9,
      reminderEndHour: 21,
      reminderIntervalMinutes: 90,
    });
    const overview = await water.getWaterOverview(USER, TIMEZONE);
    expect(overview.reminder.enabled).toBe(true);
    expect(overview.reminder.startHour).toBe(9);
    expect(overview.reminder.intervalMinutes).toBe(90);
  });

  it("does not wipe the other settings on a partial update", async () => {
    await water.setWaterPreferences(USER, { goalMl: 2000, glassMl: 400 });
    // Toggling only the reminder must keep the goal and the glass size.
    await water.setWaterPreferences(USER, { reminderEnabled: true });
    const prefs = await water.getWaterPreferences(USER);
    expect(prefs.goalMl).toBe(2000);
    expect(prefs.glassMl).toBe(400);
    expect(prefs.reminderEnabled).toBe(true);
  });

  it("clears the manual goal when goalMl is explicitly null", async () => {
    await water.setWaterPreferences(USER, { goalMl: 2000 });
    await water.setWaterPreferences(USER, { goalMl: null });
    const prefs = await water.getWaterPreferences(USER);
    expect(prefs.goalMl).toBeNull();
  });
});

describe("water logging (P1-T07)", () => {
  it("counts only plain water toward the goal", async () => {
    await dashboard.logWater(USER, 500, "water", AT_0630);
    await dashboard.logWater(USER, 300, "tea", AT_0730);
    const overview = await water.getWaterOverview(USER, TIMEZONE, NOW);
    expect(overview.consumedMl).toBe(500); // the tea is logged separately
    expect(overview.entries).toHaveLength(2);
  });

  it("keeps the other drinks visible in the daily total", async () => {
    const data = await dashboard.buildDashboard(USER, TIMEZONE, NOW);
    expect(data.water.consumedMl).toBe(500);
    expect(data.water.otherMl).toBe(300);
  });

  it("uses the personal glass size for the one-tap default", async () => {
    await water.setWaterPreferences(USER, { glassMl: 400 });
    const prefs = await water.getWaterPreferences(USER);
    expect(prefs.glassMl).toBe(400);
  });

  it("accepts a drink logged at a specific time", async () => {
    await dashboard.logWater(USER, 250, "water", AT_0800);
    const overview = await water.getWaterOverview(USER, TIMEZONE, NOW);
    const entry = overview.entries.find((e) => e.amountMl === 250 && e.loggedAt === AT_0800.toISOString());
    expect(entry).toBeDefined();
  });
});

describe("weekly history (P1-T07)", () => {
  it("returns exactly seven days ending today", async () => {
    const overview = await water.getWaterOverview(USER, TIMEZONE, NOW);
    expect(overview.week).toHaveLength(7);
    expect(overview.week[6].date).toBe("2026-12-27");
    expect(overview.week[0].date).toBe("2026-12-21");
  });

  it("puts the drinks on the right day", async () => {
    const overview = await water.getWaterOverview(USER, TIMEZONE, NOW);
    const today = overview.week[6];
    expect(today.waterMl).toBe(750); // 500 + 250
    expect(today.otherMl).toBe(300);
    expect(today.entryCount).toBe(3);
  });
});
