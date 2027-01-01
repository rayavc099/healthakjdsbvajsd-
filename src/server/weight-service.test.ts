import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "@/data/schema";

/**
 * Weight service integration tests (P1-T08).
 * The product promise here is honesty: BMI never stands alone, and a trend
 * is never claimed from too little data.
 */

const dbPath = path.join(os.tmpdir(), `health-t08-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

type WeightModule = typeof import("./weight-service");
let service: WeightModule;
let sqlite: Database.Database;

const USER = "user_t08_test";

beforeAll(async () => {
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  migrate(drizzle(sqlite, { schema }), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  const db = drizzle(sqlite, { schema });

  await db.insert(schema.users).values({ id: USER, timezone: "Asia/Tehran", locale: "fa" });
  await db.insert(schema.userProfiles).values({
    id: "profile_t08",
    userId: USER,
    sexForFormula: "male",
    birthDate: "1995-04-12",
    heightCm: 175,
    currentWeightKg: 75,
    activityLevel: "moderate",
    consentHealthDataAt: new Date(),
  });
  await db.insert(schema.userGoals).values({
    id: "goal_t08",
    userId: USER,
    goalType: "lose",
    activityLevel: "moderate",
    sessionsPerWeek: 3,
    estimatedBmr: 1700,
    estimatedTdee: 2550,
    goalKcal: 2050,
    targetWeightKg: 68,
    formulaVersion: "v1",
    effectiveFrom: new Date(),
  });

  service = await import("./weight-service");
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

describe("logWeight (P1-T08)", () => {
  it("stores a weigh-in", async () => {
    const result = await service.logWeight(USER, 74.2, new Date("2026-12-01T06:00:00.000Z"));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entry.weightKg).toBe(74.2);
  });

  it("rejects an impossible weight", async () => {
    const result = await service.logWeight(USER, 5);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("VALIDATION_ERROR");
    expect(result.messageFa).toContain("کیلوگرم");
  });

  it("updates the profile weight so the engine numbers stay consistent", async () => {
    await service.logWeight(USER, 73.4, new Date("2026-12-02T06:00:00.000Z"));
    const db = drizzle(sqlite, { schema });
    const [profile] = await db.select().from(schema.userProfiles).limit(1);
    expect(profile.currentWeightKg).toBe(73.4);
  });
});

describe("getWeightReport (P1-T08)", () => {
  it("never returns BMI without the trend and the waist beside it", async () => {
    const report = await service.getWeightReport(USER);
    expect(report.current.bmi).not.toBeNull();
    expect(report.current.bmiNote).toContain("غربالگری");
    expect(report.trend).toBeDefined();
    expect(report.current).toHaveProperty("waistCm");
    expect(report.current).toHaveProperty("goalWeightKg");
  });

  it("keeps the BMI screening note from the engine", async () => {
    const report = await service.getWeightReport(USER);
    expect(report.current.bmiNote).toContain("کنار روند وزن و دور کمر");
  });

  it("reports no trend when there is not enough data", async () => {
    const report = await service.getWeightReport(USER);
    expect(report.trend.direction).toBe("unknown");
    expect(report.trend.confidence).toBe("low");
    expect(report.trend.messageFa).toContain("داده");
  });

  it("includes the goal weight from the active goal", async () => {
    const report = await service.getWeightReport(USER);
    expect(report.current.goalWeightKg).toBe(68);
  });

  it("lists the entries newest first", async () => {
    const report = await service.getWeightReport(USER);
    expect(report.entries.length).toBeGreaterThanOrEqual(2);
    expect(report.entries[0].measuredAt >= report.entries[1].measuredAt).toBe(true);
  });

  it("provides the consistent-conditions guidance", async () => {
    const report = await service.getWeightReport(USER);
    expect(report.guidanceFa.length).toBeGreaterThanOrEqual(3);
    expect(report.guidanceFa.join(" ")).toContain("ترازو");
  });
});

describe("body measurements (P1-T08)", () => {
  it("stores the waist and shows it next to the BMI", async () => {
    const result = await service.logMeasurement(USER, { waistCm: 92 });
    expect(result.ok).toBe(true);
    const report = await service.getWeightReport(USER);
    expect(report.current.waistCm).toBe(92);
    expect(report.current.waistToHeightRatio).toBeCloseTo(92 / 175, 2);
  });

  it("rejects an impossible measurement", async () => {
    const result = await service.logMeasurement(USER, { waistCm: 400 });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("VALIDATION_ERROR");
  });

  it("rejects an impossible body-fat percentage", async () => {
    const result = await service.logMeasurement(USER, { bodyFatPercent: 90 });
    expect(result.ok).toBe(false);
  });
});

describe("a real three-week history (P1-T08)", () => {
  it("turns into a downward trend with high confidence", async () => {
    const user = "user_t08_history";
    const db = drizzle(sqlite, { schema });
    await db.insert(schema.users).values({ id: user, timezone: "Asia/Tehran", locale: "fa" });
    await db.insert(schema.userProfiles).values({
      id: "profile_t08_history",
      userId: user,
      sexForFormula: "male",
      birthDate: "1995-04-12",
      heightCm: 175,
      currentWeightKg: 80,
      activityLevel: "moderate",
      consentHealthDataAt: new Date(),
    });

    for (let i = 0; i < 21; i += 1) {
      const at = new Date(Date.UTC(2026, 11, 1 + i, 6, 0, 0));
      await service.logWeight(user, 80 - i * 0.1, at);
    }

    const report = await service.getWeightReport(user);
    expect(report.trend.direction).toBe("down");
    expect(report.trend.confidence).toBe("high");
    expect(report.trend.changePerWeekKg).toBeCloseTo(-0.7, 1);
    expect(report.points).toHaveLength(21);
    expect(report.points[20].movingAverageKg).not.toBeNull();
    // The trend is a moving average, not the raw weigh-in.
    expect(report.points[20].movingAverageKg).not.toBe(report.points[20].weightKg);
  });
});

describe("getWeightReport goal line (P4-T12)", () => {
  it("returns the goal line: anchor from the earliest weigh-in, decreasing to the target", async () => {
    const report = await service.getWeightReport(USER);
    const line = report.goalLine;
    expect(line).not.toBeNull();
    expect(line!.available).toBe(true);
    // The existing entries predate the goal's effectiveFrom, so the anchor is
    // the earliest weigh-in overall — never an invented number.
    expect(line!.anchorWeightKg).toBe(report.entries[report.entries.length - 1].weightKg);
    expect(line!.anchorDate).toBe(report.entries[report.entries.length - 1].measuredAt.slice(0, 10));
    expect(line!.targetWeightKg).toBe(68);
    expect(line!.weeklyRateKg).toBeGreaterThan(0);
    expect(line!.projectedDate).not.toBeNull();
    expect(line!.points[0].weightKg).toBe(line!.anchorWeightKg);
    expect(line!.points[line!.points.length - 1].weightKg).toBe(68);
    for (let i = 1; i < line!.points.length; i += 1) {
      expect(line!.points[i].weightKg).toBeLessThan(line!.points[i - 1].weightKg);
    }
    expect(line!.noteFa).toContain("پیش‌بینی");
  });

  it("returns null when the user has no active goal", async () => {
    const db = (await import("@/data/db")).getDb();
    await db.insert(schema.users).values({ id: "user_nogoal_t12", timezone: "Asia/Tehran", locale: "fa" });
    await db.insert(schema.userProfiles).values({
      id: "profile_nogoal_t12",
      userId: "user_nogoal_t12",
      sexForFormula: "male",
      birthDate: "1995-04-12",
      heightCm: 175,
      currentWeightKg: 75,
      activityLevel: "moderate",
      consentHealthDataAt: new Date(),
    });
    const report = await service.getWeightReport("user_nogoal_t12");
    expect(report.goalLine).toBeNull();
  });

  it("falls back to the profile weight as the anchor when nothing was weighed in", async () => {
    const db = (await import("@/data/db")).getDb();
    await db.insert(schema.users).values({ id: "user_noweight_t12", timezone: "Asia/Tehran", locale: "fa" });
    await db.insert(schema.userProfiles).values({
      id: "profile_noweight_t12",
      userId: "user_noweight_t12",
      sexForFormula: "female",
      birthDate: "1990-01-01",
      heightCm: 165,
      currentWeightKg: 65,
      activityLevel: "light",
      consentHealthDataAt: new Date(),
    });
    await db.insert(schema.userGoals).values({
      id: "goal_noweight_t12",
      userId: "user_noweight_t12",
      goalType: "lose",
      activityLevel: "light",
      sessionsPerWeek: 2,
      estimatedBmr: 1300,
      estimatedTdee: 1750,
      goalKcal: 1750,
      targetWeightKg: 60,
      formulaVersion: "v1",
      effectiveFrom: new Date("2026-11-01T00:00:00Z"),
    });
    const report = await service.getWeightReport("user_noweight_t12");
    expect(report.goalLine).not.toBeNull();
    expect(report.goalLine!.anchorWeightKg).toBe(65);
    expect(report.goalLine!.anchorDate).toBe("2026-11-01");
  });

  it("anchors on the earliest weigh-in on/after the goal's effective date", async () => {
    const db = (await import("@/data/db")).getDb();
    await db.insert(schema.users).values({ id: "user_anchor_t12", timezone: "Asia/Tehran", locale: "fa" });
    await db.insert(schema.userProfiles).values({
      id: "profile_anchor_t12",
      userId: "user_anchor_t12",
      sexForFormula: "male",
      birthDate: "1995-04-12",
      heightCm: 175,
      currentWeightKg: 72,
      activityLevel: "moderate",
      consentHealthDataAt: new Date(),
    });
    await db.insert(schema.userGoals).values({
      id: "goal_anchor_t12",
      userId: "user_anchor_t12",
      goalType: "lose",
      activityLevel: "moderate",
      sessionsPerWeek: 3,
      estimatedBmr: 1700,
      estimatedTdee: 2550,
      goalKcal: 2050,
      targetWeightKg: 68,
      formulaVersion: "v1",
      effectiveFrom: new Date("2026-11-01T00:00:00Z"),
    });
    await service.logWeight("user_anchor_t12", 74.5, new Date("2026-10-20T06:00:00Z"));
    await service.logWeight("user_anchor_t12", 74.1, new Date("2026-11-10T06:00:00Z"));
    await service.logWeight("user_anchor_t12", 73.9, new Date("2026-11-25T06:00:00Z"));
    const report = await service.getWeightReport("user_anchor_t12");
    expect(report.goalLine).not.toBeNull();
    expect(report.goalLine!.anchorDate).toBe("2026-11-10");
    expect(report.goalLine!.anchorWeightKg).toBe(74.1);
  });
});
