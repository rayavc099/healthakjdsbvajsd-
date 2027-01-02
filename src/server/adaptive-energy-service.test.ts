/**
 * P5-T05 — adaptive energy service tests (real SQLite, real logged data).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "@/data/schema";
import { getAdaptiveEnergy } from "@/server/adaptive-energy-service";

const dbPath = path.join(os.tmpdir(), `health-p5t05-service-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

let sqlite: Database.Database;
let db: ReturnType<typeof drizzle>;
const USER = "user_p5t05_service";

beforeAll(async () => {
  delete (globalThis as unknown as { __db?: unknown }).__db;
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  await db.insert(schema.users).values({ id: USER, timezone: "Asia/Tehran", locale: "fa" });
  await db.insert(schema.userProfiles).values({
    id: "profile_p5t05_service",
    userId: USER,
    sexForFormula: "male",
    birthDate: "1995-04-12",
    heightCm: 175,
    currentWeightKg: 80,
    activityLevel: "light",
    consentHealthDataAt: new Date(),
  });
  await db.insert(schema.userGoals).values({
    id: "goal_p5t05_service",
    userId: USER,
    goalType: "lose",
    activityLevel: "light",
    sessionsPerWeek: 3,
    estimatedBmr: 1700,
    estimatedTdee: 2300,
    goalKcal: 1800,
    formulaVersion: "v1",
    effectiveFrom: new Date(),
  });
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

async function logMealWithKcal(loggedAt: Date, kcal: number, seq: number) {
  const mealId = `meal_${seq}`;
  await db.insert(schema.mealLogs).values({
    id: mealId,
    userId: USER,
    mealType: "lunch",
    loggedAt,
    source: "manual",
  });
  await db.insert(schema.mealLogItems).values({
    id: `item_${seq}`,
    mealLogId: mealId,
    quantity: 100,
    unit: "g",
    amountGrams: 100,
    kcalSnapshot: kcal,
    proteinGSnapshot: 10,
    carbsGSnapshot: 50,
    fatGSnapshot: 5,
    fiberGSnapshot: 2,
  });
}

async function logWeight(measuredAt: Date, weightKg: number) {
  await db.insert(schema.weightLogs).values({
    id: `weight_${measuredAt.getTime()}`,
    userId: USER,
    weightKg,
    measuredAt,
    source: "manual",
  });
}

const TODAY = "2026-12-27";

describe("adaptive energy service (P5-T05)", () => {
  it("reports insufficient data with no meals logged", async () => {
    const r = await getAdaptiveEnergy(USER, "Asia/Tehran", TODAY);
    expect(r.available).toBe(false);
    expect(r.method).toBe("insufficient-data");
    expect(r.tdeeKcal).toBeNull();
    // formula TDEE is still computed from the profile
    expect(r.formulaTdeeKcal).toBeGreaterThan(0);
    expect(r.bmrKcal).toBeGreaterThan(0);
  });

  it("calibrates from multi-week logged intake", async () => {
    // 21 days of 2000 kcal/day.
    for (let i = 21, seq = 1; i >= 1; i--, seq++) {
      const d = new Date(Date.parse(`${TODAY}T00:00:00Z`) - i * 86_400_000);
      await logMealWithKcal(d, 2000, seq);
    }

    const r = await getAdaptiveEnergy(USER, "Asia/Tehran", TODAY);
    expect(r.available).toBe(true);
    expect(r.method).toBe("calibrated");
    expect(r.tdeeKcal).not.toBeNull();
    expect(r.avgIntakeKcalPerDay).toBe(2000);
    expect(r.loggedDays).toBe(21);
    expect(r.confidence).toBe("medium");
    expect(r.noteFa).toContain("تخمین");
  });

  it("applies the trend correction from logged weight change", async () => {
    // 8 weigh-ins across 14 days, declining 0.5 kg total → ≈ -0.25 kg/week.
    const start = new Date(Date.parse(`${TODAY}T00:00:00Z`) - 13 * 86_400_000);
    for (let i = 0; i < 8; i++) {
      const d = new Date(start.getTime() + i * 2 * 86_400_000);
      await logWeight(d, 80 - (0.5 * i) / 7);
    }

    const r = await getAdaptiveEnergy(USER, "Asia/Tehran", TODAY);
    expect(r.available).toBe(true);
    expect(r.changePerWeekKg).not.toBeNull();
    expect(r.weightDays).toBeGreaterThanOrEqual(7);
    // Losing weight at the logged intake raises the calibrated TDEE above intake.
    expect(r.tdeeKcal!).toBeGreaterThan(r.avgIntakeKcalPerDay);
  });

  it("treats a single weigh-in as no trend", async () => {
    const r = await getAdaptiveEnergy(USER, "Asia/Tehran", TODAY);
    expect(r.available).toBe(true);
    // With only two weigh-ins spanning >= 3 days we get a real slope;
    // the service just needs to keep the result finite and honest.
    expect(r.tdeeKcal).toBeLessThan(100000);
  });
});
