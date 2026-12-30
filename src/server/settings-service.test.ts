import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { eq } from "drizzle-orm";
import * as schema from "@/data/schema";

/**
 * Settings / consents / privacy service integration tests (P1-T09).
 * These run against a REAL SQLite file, not a mock.
 */

const dbPath = path.join(os.tmpdir(), `health-t09-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

type SettingsModule = typeof import("./settings-service");
type ProfileModule = typeof import("./profile-service");
let service: SettingsModule;
let profileService: ProfileModule;
let sqlite: Database.Database;
let db: ReturnType<typeof drizzle<typeof schema>>;

const USER = "user_t09";
const OTHER_USER = "user_t09_other";

async function seedUser(id: string, phone: string) {
  await db.insert(schema.users).values({ id, phone, timezone: "Asia/Tehran", locale: "fa" });
  await db.insert(schema.userProfiles).values({
    id: `profile_${id}`,
    userId: id,
    sexForFormula: "female",
    birthDate: "1994-05-10",
    heightCm: 165,
    currentWeightKg: 62,
    activityLevel: "light",
    consentHealthDataAt: new Date(),
  });
  await db.insert(schema.userGoals).values({
    id: `goal_${id}`,
    userId: id,
    goalType: "maintain",
    activityLevel: "light",
    sessionsPerWeek: 2,
    estimatedBmr: 1350,
    estimatedTdee: 1856,
    goalKcal: 1856,
    formulaVersion: "v1",
    effectiveFrom: new Date(),
  });
}

beforeAll(async () => {
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  migrate(drizzle(sqlite, { schema }), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  db = drizzle(sqlite, { schema });

  await seedUser(USER, "+989125550011");
  await seedUser(OTHER_USER, "+989125550012");

  await db.insert(schema.subscriptionPlans).values({
    id: "plan_free_t09",
    key: "free",
    nameFa: "رایگان",
    priceMonthlyToman: null,
    priceYearlyToman: null,
    limitsJson: JSON.stringify({ aiRequestsPerDay: 10, photoAnalysesPerDay: 0 }),
    sortOrder: 0,
    isActive: true,
  });
  await db.insert(schema.subscriptions).values({
    id: "sub_t09",
    userId: USER,
    planId: "plan_free_t09",
    status: "active",
    startedAt: new Date(),
    currentPeriodStart: new Date(),
    currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
  });
  // A reference food for the shopping-list rows (P2-T04).
  await db.insert(schema.foodItems).values({
    id: "food_t09_lentils",
    nameFa: "عدس",
    nameEn: "Lentils",
    category: "legume",
    preparationMethod: "raw",
    visibility: "reference",
    verificationStatus: "estimated",
  });

  service = await import("./settings-service");
  profileService = await import("./profile-service");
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

describe("unit preferences (P1-T09)", () => {
  it("returns metric defaults when the user never set anything", async () => {
    expect(await service.getUserSettings(USER)).toEqual({ weightUnit: "kg", volumeUnit: "ml" });
  });

  it("stores the chosen units", async () => {
    const result = await service.setUserSettings(USER, { weightUnit: "lb" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.weightUnit).toBe("lb");
    expect(await service.getUserSettings(USER)).toEqual({ weightUnit: "lb", volumeUnit: "ml" });
  });

  it("keeps the other field on a partial update", async () => {
    const result = await service.setUserSettings(USER, { volumeUnit: "l" });
    expect(result.ok).toBe(true);
    expect(await service.getUserSettings(USER)).toEqual({ weightUnit: "lb", volumeUnit: "l" });
  });

  it("rejects an invalid unit with 422-shaped issues", async () => {
    const result = await service.setUserSettings(USER, { weightUnit: "oz" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("VALIDATION_ERROR");
    expect(result.issues).toBeDefined();
  });

  it("does not leak another user's settings", async () => {
    expect(await service.getUserSettings(OTHER_USER)).toEqual({ weightUnit: "kg", volumeUnit: "ml" });
  });
});

describe("consents (P1-T09)", () => {
  it("starts with optional consents denied", async () => {
    const consents = await service.getConsents(USER);
    const byKey = Object.fromEntries(consents.map((c) => [c.key, c.granted]));
    expect(byKey.health_data).toBe(true);
    expect(byKey.ai_personalization).toBe(false);
    expect(byKey.ai_training).toBe(false);
    expect(byKey.analytics).toBe(false);
    expect(byKey.marketing).toBe(false);
  });

  it("records the grant with a timestamp", async () => {
    const result = await service.setConsent(USER, "ai_training", true);
    expect(result.ok).toBe(true);
    const consents = await service.getConsents(USER);
    const training = consents.find((c) => c.key === "ai_training");
    expect(training?.granted).toBe(true);
    expect(training?.grantedAt).not.toBeNull();
    expect(training?.revokedAt).toBeNull();
  });

  it("records the revocation with a timestamp", async () => {
    await service.setConsent(USER, "ai_training", false);
    const training = (await service.getConsents(USER)).find((c) => c.key === "ai_training");
    expect(training?.granted).toBe(false);
    expect(training?.revokedAt).not.toBeNull();
  });

  it("refuses to revoke the required health-data consent", async () => {
    const result = await service.setConsent(USER, "health_data", false);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("CONSENT_REQUIRED");
    const health = (await service.getConsents(USER)).find((c) => c.key === "health_data");
    expect(health?.granted).toBe(true);
  });

  it("rejects an unknown consent key", async () => {
    const result = await service.setConsent(USER, "sell_data", true);
    expect(result.ok).toBe(false);
  });

  it("keeps each user's consents separate", async () => {
    await service.setConsent(OTHER_USER, "analytics", true);
    expect(await service.hasConsent(OTHER_USER, "analytics")).toBe(true);
    expect(await service.hasConsent(USER, "analytics")).toBe(false);
  });
});

describe("AI usage (P1-T09)", () => {
  it("returns the plan's daily cap and the used requests", async () => {
    await db.insert(schema.aiUsageLogs).values({
      id: "usage_t09_1",
      userId: USER,
      feature: "chat",
      provider: "test",
      model: "test-model",
      tokensIn: 120,
      tokensOut: 60,
      costMicroUsd: 15,
      status: "success",
      createdAt: new Date(),
    });
    const usage = await service.getAiUsageSummary(USER);
    expect(usage.dailyLimit).toBe(10);
    expect(usage.requestsToday).toBe(1);
    expect(usage.remainingToday).toBe(9);
    expect(usage.tokensInLast30Days).toBe(120);
    expect(usage.byFeature[0]).toEqual({ feature: "chat", requests: 1 });
  });

  it("never counts another user's usage", async () => {
    const other = await service.getAiUsageSummary(OTHER_USER);
    expect(other.requestsToday).toBe(0);
    expect(other.requestsLast30Days).toBe(0);
  });
});

describe("data export (P1-T09)", () => {
  it("contains everything we hold about that user", async () => {
    await db.insert(schema.weightLogs).values({
      id: "weight_t09_1",
      userId: USER,
      weightKg: 61.8,
      measuredAt: new Date(),
      source: "manual",
    });
    await db.insert(schema.waterLogs).values({
      id: "water_t09_1",
      userId: USER,
      amountMl: 250,
      beverageType: "water",
      loggedAt: new Date(),
    });

    await db.insert(schema.userPantryItems).values({
      id: "pantry_t09_1",
      userId: USER,
      foodItemId: "food_t09_lentils",
      amountGrams: 120,
    });
    await db.insert(schema.shoppingListChecks).values({
      id: "check_t09_1",
      userId: USER,
      startDate: "2026-12-26",
      foodItemId: "food_t09_lentils",
    });

    const data = await service.exportUserData(USER);
    expect(data.user.id).toBe(USER);
    expect(data.profile).toBeTruthy();
    expect(data.goals.length).toBeGreaterThan(0);
    expect(data.weightLogs.length).toBeGreaterThan(0);
    expect(data.waterLogs.length).toBeGreaterThan(0);
    expect(data.consents.length).toBe(5);
    expect(data.settings.weightUnit).toBe("lb");
    // The shopping-list notes are part of the user's data (P2-T04).
    expect(data.pantryItems.length).toBeGreaterThan(0);
    expect(data.shoppingListChecks.length).toBeGreaterThan(0);
  });

  it("does not include another user's data", async () => {
    const data = await service.exportUserData(OTHER_USER);
    expect(data.weightLogs).toHaveLength(0);
    expect(data.waterLogs).toHaveLength(0);
    expect(data.user.id).toBe(OTHER_USER);
  });
});

describe("profile & goal editing (P1-T09)", () => {
  it("updates the profile fields that were sent", async () => {
    const result = await profileService.updateProfile(USER, { heightCm: 166, waistCm: 72 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.profile.heightCm).toBe(166);
    expect(result.profile.waistCm).toBe(72);
  });

  it("creates a NEW goal row and supersedes the old one", async () => {
    const before = await db.select().from(schema.userGoals).where(eq(schema.userGoals.userId, USER));
    const result = await profileService.updateGoal(USER, {
      goalType: "lose",
      targetWeightKg: 58,
      activityLevel: "moderate",
      sessionsPerWeek: 3,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const after = await db.select().from(schema.userGoals).where(eq(schema.userGoals.userId, USER));
    expect(after.length).toBe(before.length + 1);
    const active = after.filter((g) => g.supersededAt == null);
    expect(active).toHaveLength(1);
    expect(active[0].goalType).toBe("lose");
    expect(active[0].targetWeightKg).toBe(58);
    // The engine snapshot is recomputed, never copied from the old row.
    expect(active[0].goalKcal).not.toBe(before[0].goalKcal);
    expect(active[0].formulaVersion).toBe("v1");
  });
});

describe("account deletion (P1-T09)", () => {
  it("purges the health data and anonymizes the account", async () => {
    const result = await service.deleteAccount(USER);
    expect(result.ok).toBe(true);
    expect(result.purged.weightLogs).toBeGreaterThan(0);
    expect(result.purged.waterLogs).toBeGreaterThan(0);

    const weights = await db.select().from(schema.weightLogs).where(eq(schema.weightLogs.userId, USER));
    expect(weights).toHaveLength(0);
    const profiles = await db.select().from(schema.userProfiles).where(eq(schema.userProfiles.userId, USER));
    expect(profiles).toHaveLength(0);
    const goals = await db.select().from(schema.userGoals).where(eq(schema.userGoals.userId, USER));
    expect(goals).toHaveLength(0);
    const consents = await db.select().from(schema.userConsents).where(eq(schema.userConsents.userId, USER));
    expect(consents).toHaveLength(0);
    // The shopping-list notes go with the account (P2-T04).
    const pantry = await db
      .select()
      .from(schema.userPantryItems)
      .where(eq(schema.userPantryItems.userId, USER));
    expect(pantry).toHaveLength(0);
    const checks = await db
      .select()
      .from(schema.shoppingListChecks)
      .where(eq(schema.shoppingListChecks.userId, USER));
    expect(checks).toHaveLength(0);

    const [user] = await db.select().from(schema.users).where(eq(schema.users.id, USER));
    expect(user.status).toBe("deleted");
    expect(user.phone).toBeNull();
    expect(user.email).toBeNull();
    expect(user.deletedAt).not.toBeNull();
  });

  it("leaves the other user's data untouched", async () => {
    const [other] = await db.select().from(schema.users).where(eq(schema.users.id, OTHER_USER));
    expect(other.status).toBe("active");
    const profiles = await db.select().from(schema.userProfiles).where(eq(schema.userProfiles.userId, OTHER_USER));
    expect(profiles).toHaveLength(1);
  });
});
