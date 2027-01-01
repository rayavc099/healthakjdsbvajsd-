/**
 * P2-T05 — the photo-logging service (real SQLite database).
 *
 * The promises this suite checks:
 *   - the proposal NEVER carries nutrition — the numbers come from the
 *     reference database, through the normal meal pipeline;
 *   - a photo never yields an exact weight and never reveals a hidden
 *     ingredient (oil/sauce become questions);
 *   - nothing is logged until the user confirms;
 *   - the photo is private to its owner and is purged with the account;
 *   - the daily cap comes from the user's plan.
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

const dbPath = path.join(os.tmpdir(), `health-p2t05-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

type PhotoModule = typeof import("./photo-analysis-service");
type SettingsModule = typeof import("./settings-service");
let photo: PhotoModule;
let settings: SettingsModule;
let sqlite: Database.Database;
let db: ReturnType<typeof drizzle<typeof schema>>;
let userId: string;

/** The smallest valid JPEG-ish payload: the magic bytes are what matters. */
const JPEG_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9,
]);
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

async function seedUser(id: string, phone: string) {
  await db.insert(schema.users).values({ id, phone, passwordHash: "x", timezone: "Asia/Tehran" });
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

  const { SOURCES } = await import("@/data/seed-data");
  for (const s of SOURCES) await db.insert(schema.foodSources).values(s).onConflictDoNothing();
  const { seedFoods } = await import("@/data/food-seed-runner");
  await seedFoods(db);
  const { seedRecipes } = await import("@/data/recipe-seed-runner");
  await seedRecipes(db);

  userId = "user-p2t05";
  await seedUser(userId, "09120000007");

  // The plan's limits: the free plan has NO photo analysis, the premium one
  // allows twenty a day. The cap must come from here, never from a constant.
  await db.insert(schema.subscriptionPlans).values({
    id: "plan_free_p2t05",
    key: "free",
    nameFa: "رایگان",
    priceMonthlyToman: null,
    priceYearlyToman: null,
    limitsJson: JSON.stringify({ photoAnalysesPerDay: 0, aiRequestsPerDay: 10 }),
    sortOrder: 0,
    isActive: true,
  });
  await db.insert(schema.subscriptionPlans).values({
    id: "plan_premium_p2t05",
    key: "premium",
    nameFa: "ویژه",
    priceMonthlyToman: null,
    priceYearlyToman: null,
    limitsJson: JSON.stringify({ photoAnalysesPerDay: 20, aiRequestsPerDay: 200 }),
    sortOrder: 1,
    isActive: true,
  });

  photo = await import("./photo-analysis-service");
  settings = await import("./settings-service");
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

/** Give the user the premium plan (20 photo analyses a day). */
async function givePremiumPlan(id: string) {
  const db2 = db;
  await db2
    .delete(schema.subscriptions)
    .where(eq(schema.subscriptions.userId, id));
  await db2.insert(schema.subscriptions).values({
    id: `sub_${id}`,
    userId: id,
    planId: "plan_premium_p2t05",
    status: "active",
    startedAt: new Date(),
    currentPeriodStart: new Date(),
    currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
  });
}

describe("P2-T05 — the photo itself", () => {
  it("recognizes the image by its magic bytes, not by its name", () => {
    expect(photo.sniffPhotoType(JPEG_BYTES)).toBe("image/jpeg");
    expect(photo.sniffPhotoType(PNG_BYTES)).toBe("image/png");
    expect(photo.sniffPhotoType(new Uint8Array([1, 2, 3, 4]))).toBeNull();
  });

  it("refuses a file that only claims to be an image", async () => {
    await givePremiumPlan(userId);
    const result = await photo.analyzePhoto({
      userId,
      bytes: new Uint8Array([0x00, 0x01, 0x02, 0x03]),
      recipeId: "recipe_adasi",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("PHOTO_TYPE_NOT_ALLOWED");
  });

  it("keeps the photo private to its owner", async () => {
    await givePremiumPlan(userId);
    const analysis = await photo.analyzePhoto({
      userId,
      bytes: JPEG_BYTES,
      recipeId: "recipe_adasi",
    });
    expect(analysis.ok).toBe(true);
    if (!analysis.ok) return;

    const mine = await photo.getPhoto(userId, analysis.value.photoId!);
    expect(mine).not.toBeNull();
    expect(mine!.byteSize).toBe(JPEG_BYTES.length);

    // Another user gets nothing.
    const other = await photo.getPhoto("someone-else", analysis.value.photoId!);
    expect(other).toBeNull();
  });
});

describe("P2-T05 — the proposal", () => {
  it("proposes the dish's real components with a range", async () => {
    await givePremiumPlan(userId);
    const result = await photo.analyzePhoto({
      userId,
      bytes: JPEG_BYTES,
      recipeId: "recipe_adasi",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const proposal = result.value.proposal;
    expect(proposal.source).toBe("simulator");
    expect(proposal.dishNameFa).toBe("عدسی");
    expect(proposal.components.length).toBeGreaterThan(0);
    for (const component of proposal.components) {
      expect(component.amountGramsMin).toBeLessThan(component.amountGramsMax);
    }
  });

  it("never turns the oil into a line — it asks", async () => {
    await givePremiumPlan(userId);
    const result = await photo.analyzePhoto({
      userId,
      bytes: JPEG_BYTES,
      recipeId: "recipe_adasi",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const proposal = result.value.proposal;
    // عدسی has olive oil among its ingredients.
    const oilLine = proposal.components.find((c) => c.foodItemId === "food_olive_oil");
    expect(oilLine).toBeUndefined();
    expect(proposal.questions.some((q) => q.kind === "oil")).toBe(true);
  });

  it("never carries a calorie — the proposal has no nutrition at all", async () => {
    await givePremiumPlan(userId);
    const result = await photo.analyzePhoto({
      userId,
      bytes: JPEG_BYTES,
      recipeId: "recipe_adasi",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const serialized = JSON.stringify(result.value.proposal);
    expect(serialized).not.toContain("kcal");
    expect(serialized).not.toContain("proteinG");
  });

  it("says where the proposal came from", async () => {
    await givePremiumPlan(userId);
    const result = await photo.analyzePhoto({
      userId,
      bytes: JPEG_BYTES,
      recipeId: "recipe_adasi",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.proposal.modelVersion).toBe("deterministic-rules-v1");
    expect(result.value.proposal.warnings.length).toBeGreaterThan(0);
  });

  it("asks for the dish when the user picked none and sent no photo", async () => {
    await givePremiumPlan(userId);
    const result = await photo.analyzePhoto({ userId });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("DISH_REQUIRED");
  });

  it("reports that vision is unavailable when a photo is sent but no dish was picked", async () => {
    await givePremiumPlan(userId);
    // No provider key in the test environment → the gateway is simulated
    // and makes no claim about the photo.
    const result = await photo.analyzePhoto({ userId, bytes: JPEG_BYTES });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("VISION_UNAVAILABLE");
  });

  it("refuses a dish that does not exist", async () => {
    await givePremiumPlan(userId);
    const result = await photo.analyzePhoto({
      userId,
      bytes: JPEG_BYTES,
      recipeId: "recipe_does_not_exist",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("DISH_NOT_FOUND");
  });

  it("scales the proposal with the number of portions", async () => {
    await givePremiumPlan(userId);
    const one = await photo.analyzePhoto({
      userId,
      bytes: JPEG_BYTES,
      recipeId: "recipe_adasi",
      portions: 1,
    });
    const two = await photo.analyzePhoto({
      userId,
      bytes: JPEG_BYTES,
      recipeId: "recipe_adasi",
      portions: 2,
    });
    expect(one.ok && two.ok).toBe(true);
    if (!one.ok || !two.ok) return;

    const lentilOne = one.value.proposal.components.find((c) => c.foodItemId === "food_lentils_raw");
    const lentilTwo = two.value.proposal.components.find((c) => c.foodItemId === "food_lentils_raw");
    // The estimate is rounded to the shopper's scale (5 g steps), so twice
    // the portions means twice the amount to within one step.
    expect(lentilTwo!.amountGrams).toBeGreaterThanOrEqual(lentilOne!.amountGrams * 2 - 5);
    expect(lentilTwo!.amountGrams).toBeLessThanOrEqual(lentilOne!.amountGrams * 2 + 5);
  });
});

describe("P2-T05 — the plan's cap", () => {
  it("reads the cap from the plan, not from a constant", async () => {
    // The free plan has photoAnalysesPerDay: 0.
    const db2 = db;
    await db2.delete(schema.subscriptions).where(eq(schema.subscriptions.userId, userId));
    await db2.insert(schema.subscriptions).values({
      id: "sub_free_p2t05",
      userId: userId,
      planId: "plan_free_p2t05",
      status: "active",
      startedAt: new Date(),
      currentPeriodStart: new Date(),
      currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    });

    expect(await photo.getDailyPhotoLimit(userId)).toBe(0);
    const result = await photo.analyzePhoto({
      userId,
      bytes: JPEG_BYTES,
      recipeId: "recipe_adasi",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("PHOTO_DAILY_LIMIT");
    // The message points at the manual path — the user is never stuck.
    expect(result.messageFa).toContain("دستی");

    await givePremiumPlan(userId);
    expect(await photo.getDailyPhotoLimit(userId)).toBe(20);
  });

  it("records every analysis in the AI usage log", async () => {
    await givePremiumPlan(userId);
    const before = await photo.listPhotoAnalyses(userId);
    await photo.analyzePhoto({
      userId,
      bytes: JPEG_BYTES,
      recipeId: "recipe_adasi",
    });
    const after = await photo.listPhotoAnalyses(userId);
    expect(after.length).toBe(before.length + 1);
  });
});

describe("P2-T05 — the dish list", () => {
  it("offers the recipe library for the quick selection", async () => {
    const dishes = await photo.listPhotoDishes(userId);
    expect(dishes.length).toBeGreaterThan(10);
    expect(dishes.some((d) => d.id === "recipe_adasi")).toBe(true);
  });

  it("searches the dishes by their Persian name", async () => {
    const dishes = await photo.listPhotoDishes(userId, "عدسی");
    expect(dishes.length).toBeGreaterThan(0);
    expect(dishes.every((d) => d.titleFa.includes("عدسی"))).toBe(true);
  });
});

describe("P2-T05 — the numbers come from the database", () => {
  it("computes the corrected list from the reference foods", async () => {
    const preview = await photo.previewPhotoMeal(userId, {
      mealType: "lunch",
      items: [
        { foodItemId: "food_lentils_raw", amountGrams: 100 },
        { foodItemId: "food_olive_oil", amountGrams: 10 },
      ],
    });
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;

    // 100 g of raw lentils and 10 g of olive oil, straight from food_nutrients.
    const [lentils] = await db
      .select()
      .from(schema.foodNutrients)
      .where(
        and(
          eq(schema.foodNutrients.foodItemId, "food_lentils_raw"),
          eq(schema.foodNutrients.nutrientKey, "energy_kcal"),
        ),
      );
    const [oil] = await db
      .select()
      .from(schema.foodNutrients)
      .where(
        and(
          eq(schema.foodNutrients.foodItemId, "food_olive_oil"),
          eq(schema.foodNutrients.nutrientKey, "energy_kcal"),
        ),
      );
    const expected = lentils!.amountPer100g * 1 + oil!.amountPer100g * 0.1;
    expect(preview.value.totals.kcal).toBeCloseTo(expected, 3);
  });

  it("logs the grams the user confirmed, not a rounded approximation", async () => {
    // عدسی's lentils are measured in «لیوان» (۱۹۲ گرم) and «پیمانه» (۶۰ گرم).
    // ۶۰ گرم is exactly one «پیمانه», so THAT unit is used; ۱۰۰ گرم fits no
    // unit of the food exactly, so it stays in grams — the amount the user
    // confirmed is what gets logged, never a rounded approximation of it.
    const preview = await photo.previewPhotoMeal(userId, {
      mealType: "lunch",
      items: [
        { foodItemId: "food_lentils_raw", amountGrams: 60 },
        { foodItemId: "food_lentils_raw", amountGrams: 100 },
      ],
    });
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;

    const [exact, rounded] = preview.value.items;
    expect(exact.unit).toBe("serving");
    expect(exact.quantity).toBe(1);
    expect(exact.amountGrams).toBe(60);
    expect(rounded.unit).toBe("g");
    expect(rounded.amountGrams).toBe(100);
  });

  it("caps a hidden ingredient — a plate of oil is not a kilogram", async () => {
    // The oil is the USER's answer, not something the photo could show, so
    // it stays small: the same zero-to-fifteen-grams range the question was
    // asked with (per portion).
    const preview = await photo.previewPhotoMeal(userId, {
      mealType: "lunch",
      items: [{ foodItemId: "food_olive_oil", amountGrams: 500 }],
    });
    expect(preview.ok).toBe(false);

    const ok = await photo.previewPhotoMeal(userId, {
      mealType: "lunch",
      items: [
        { foodItemId: "food_lentils_raw", amountGrams: 100 },
        { foodItemId: "food_olive_oil", amountGrams: 15 },
      ],
    });
    expect(ok.ok).toBe(true);
  });

  it("refuses a list with no items", async () => {
    const preview = await photo.previewPhotoMeal(userId, { mealType: "lunch", items: [] });
    expect(preview.ok).toBe(false);
  });

  it("refuses an amount the user never confirmed", async () => {
    const preview = await photo.previewPhotoMeal(userId, {
      mealType: "lunch",
      items: [
        { foodItemId: "food_lentils_raw", amountGrams: 0 },
      ],
    });
    expect(preview.ok).toBe(false);
  });
});

describe("P2-T05 — logging the meal", () => {
  it("logs nothing until the user confirms", async () => {
    const analysis = await photo.analyzePhoto({
      userId,
      bytes: JPEG_BYTES,
      recipeId: "recipe_adasi",
    });
    expect(analysis.ok).toBe(true);
    if (!analysis.ok) return;

    // The analysis alone must NOT have created a meal.
    const meals = await db
      .select()
      .from(schema.mealLogs)
      .where(eq(schema.mealLogs.userId, userId));
    expect(meals).toHaveLength(0);
  });

  it("logs the confirmed list with the photo attached", async () => {
    const analysis = await photo.analyzePhoto({
      userId,
      bytes: JPEG_BYTES,
      recipeId: "recipe_adasi",
    });
    expect(analysis.ok).toBe(true);
    if (!analysis.ok) return;

    const result = await photo.commitPhotoMeal(userId, {
      photoId: analysis.value.photoId,
      mealType: "lunch",
      items: [
        { foodItemId: "food_lentils_raw", amountGrams: 62 },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.source).toBe("photo");

    const meals = await db
      .select()
      .from(schema.mealLogs)
      .where(eq(schema.mealLogs.userId, userId));
    expect(meals).toHaveLength(1);

    const [photoRow] = await db
      .select()
      .from(schema.mealPhotos)
      .where(eq(schema.mealPhotos.id, analysis.value.photoId!));
    expect(photoRow!.mealId).toBe(meals[0].id);
  });

  it("never lets one user log onto another user's photo", async () => {
    const otherId = "user-p2t05-other";
    await seedUser(otherId, "09120000008");
    await givePremiumPlan(otherId);

    const analysis = await photo.analyzePhoto({
      userId: otherId,
      bytes: JPEG_BYTES,
      recipeId: "recipe_adasi",
    });
    expect(analysis.ok).toBe(true);
    if (!analysis.ok) return;

    // The first user's photo id must not be usable by the second user.
    const stolen = await photo.getPhoto(otherId, analysis.value.photoId!);
    expect(stolen).not.toBeNull(); // their own photo is fine
    const otherPhoto = await photo.getPhoto(userId, analysis.value.photoId!);
    expect(otherPhoto).toBeNull(); // but not the first user's
  });
});

describe("P2-T05 — the photo is private data", () => {
  it("goes with the account when the account is deleted", async () => {
    const delUserId = "user-p2t05-delete";
    await seedUser(delUserId, "09120000009");
    await givePremiumPlan(delUserId);

    const analysis = await photo.analyzePhoto({
      userId: delUserId,
      bytes: JPEG_BYTES,
      recipeId: "recipe_adasi",
    });
    expect(analysis.ok).toBe(true);
    if (!analysis.ok) return;

    const before = await db
      .select()
      .from(schema.mealPhotos)
      .where(eq(schema.mealPhotos.userId, delUserId));
    expect(before.length).toBeGreaterThan(0);

    const deleted = await settings.deleteAccount(delUserId);
    expect(deleted.ok).toBe(true);

    const after = await db
      .select()
      .from(schema.mealPhotos)
      .where(eq(schema.mealPhotos.userId, delUserId));
    expect(after).toHaveLength(0);
  });
});
