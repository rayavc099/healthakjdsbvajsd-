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
 * P1-T10 — the CORE end-to-end flow, run deterministically against a real
 * SQLite database (the same flow the live script `scripts/e2e-core-flow.mjs`
 * runs over HTTP).
 *
 * register → onboarding → log «عدس‌پلو» + water → the calorie ring matches
 * a HAND calculation.
 *
 * The hand calculation re-derives every number from the RAW reference rows
 * and the published formulas, independently of the app's own code path. If the
 * two disagree, the app is wrong — not the test.
 */

const dbPath = path.join(os.tmpdir(), `health-t10-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

type ProfileModule = typeof import("./profile-service");
type MealModule = typeof import("./meal-service");
type DashboardModule = typeof import("./dashboard-service");
type WaterModule = typeof import("./water-service");
let profileService: ProfileModule;
let mealService: MealModule;
let dashboardService: DashboardModule;
let waterService: WaterModule;
let sqlite: Database.Database;
let db: ReturnType<typeof drizzle<typeof schema>>;

const USER = "user_t10_test";
const TIMEZONE = "Asia/Tehran";

/* ------------------------------------------------------ hand calculation */

/** Mifflin-St Jeor + the published activity factor + the goal adjustment. */
function handGoal(input: {
  sex: "male" | "female";
  ageYears: number;
  heightCm: number;
  weightKg: number;
  activityLevel: string;
  goalType: string;
}) {
  const bmr =
    10 * input.weightKg +
    6.25 * input.heightCm -
    5 * input.ageYears +
    (input.sex === "male" ? 5 : -161);
  const factor = { sedentary: 1.2, light: 1.375, moderate: 1.55, active: 1.725, very_active: 1.9 }[
    input.activityLevel
  ] as number;
  const tdee = bmr * factor;
  const adjustment = { lose: -500, maintain: 0, gain: 300, muscle: 250 }[input.goalType] as number;
  const floor = input.sex === "male" ? 1500 : 1200;
  return { bmr, tdee, goalKcal: Math.max(tdee + adjustment, floor) };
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

  await db.insert(schema.users).values({ id: USER, timezone: TIMEZONE, locale: "fa" });

  profileService = await import("./profile-service");
  mealService = await import("./meal-service");
  dashboardService = await import("./dashboard-service");
  waterService = await import("./water-service");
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

describe("P1-T10 core flow (register → onboarding → meal + water → ring)", () => {
  const BIRTH_ISO = "1991-08-03"; // = Jalali 1370/05/12
  const HEIGHT_CM = 175;
  const WEIGHT_KG = 80;
  const ACTIVITY = "moderate";
  const GOAL_TYPE = "lose";
  const FOOD_ID = "food_adas_polo";
  const UNIT = "serving";
  const QUANTITY = 1;
  const GLASS_ML = 250;

  let hand: { bmr: number; tdee: number; goalKcal: number };
  let handMeal: { grams: number; kcal: number; proteinG: number; carbsG: number; fatG: number };

  it("step 0 — a brand-new user has no dashboard goal and no ring to show", async () => {
    // The DoD promises a new user is never shown a number the engine cannot
    // back. Before onboarding there is no profile, so there must be no goal.
    const fresh = await dashboardService.buildDashboard(USER, TIMEZONE);
    expect(fresh.needsOnboarding).toBe(true);
    expect(fresh.goalKcal).toBe(0);
    expect(fresh.consumedKcal).toBe(0);
    expect(fresh.remainingKcal).toBe(0);
    expect(fresh.mealCount).toBe(0);
  });

  it("step 1 — the reference DB really contains عدس‌پلو with its own units", async () => {
    const food = await db
      .select()
      .from(schema.foodItems)
      .where(eq(schema.foodItems.id, FOOD_ID))
      .limit(1);
    expect(food).toHaveLength(1);
    expect(food[0].nameFa).toBe("عدس‌پلو");

    const portions = await db
      .select()
      .from(schema.foodPortions)
      .where(eq(schema.foodPortions.foodItemId, FOOD_ID));
    const serving = portions.find((p) => p.unit === UNIT);
    expect(serving?.gramsPerUnit).toBe(280);

    const nutrients = await db
      .select()
      .from(schema.foodNutrients)
      .where(eq(schema.foodNutrients.foodItemId, FOOD_ID));
    const per = (key: string) => nutrients.find((n) => n.nutrientKey === key)?.amountPer100g ?? 0;

    // The hand calculation: grams from the food's OWN portion table, then
    // nutrients scaled from the per-100 g rows.
    const grams = QUANTITY * (serving?.gramsPerUnit ?? 0);
    handMeal = {
      grams,
      kcal: per("energy_kcal") * (grams / 100),
      proteinG: per("protein_g") * (grams / 100),
      carbsG: per("carbs_g") * (grams / 100),
      fatG: per("fat_g") * (grams / 100),
    };
    expect(handMeal.grams).toBe(280);
    expect(handMeal.kcal).toBeCloseTo(414.4, 6);
  });

  it("step 2 — onboarding builds the engine goal and it matches the hand calculation", async () => {
    const ageYears = 35; // BIRTH_ISO → today
    hand = handGoal({
      sex: "male",
      ageYears,
      heightCm: HEIGHT_CM,
      weightKg: WEIGHT_KG,
      activityLevel: ACTIVITY,
      goalType: GOAL_TYPE,
    });

    const validated = {
      birthDateIso: BIRTH_ISO,
      ageYears,
      input: {
        sexForFormula: "male" as const,
        birthJalali: { jy: 1370, jm: 5, jd: 12 },
        heightCm: HEIGHT_CM,
        currentWeightKg: WEIGHT_KG,
        goalType: GOAL_TYPE as "lose",
        activityLevel: ACTIVITY as "moderate",
        sessionsPerWeek: 3,
      },
    };
    const summary = profileService.buildHealthSummary(validated);

    expect(summary.bmr).toBeCloseTo(hand.bmr, 6);
    expect(summary.estimatedTdee).toBeCloseTo(hand.tdee, 6);
    expect(summary.goalKcal).toBeCloseTo(hand.goalKcal, 6);

    await profileService.saveOnboarding(USER, validated.input, validated);

    const goals = await db.select().from(schema.userGoals).where(eq(schema.userGoals.userId, USER));
    expect(goals).toHaveLength(1);
    expect(goals[0].goalKcal).toBeCloseTo(hand.goalKcal, 6);
    expect(goals[0].formulaVersion).toBe("v1");
  });

  it("step 3 — logging عدس‌پلو reproduces the hand calculation exactly", async () => {
    const result = await mealService.createMeal(USER, {
      mealType: "lunch",
      source: "manual",
      items: [{ foodItemId: FOOD_ID, quantity: QUANTITY, unit: UNIT }],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const item = result.value.items[0];
    expect(item.nameFa).toBe("عدس‌پلو");
    expect(item.amountGrams).toBeCloseTo(handMeal.grams, 6);
    expect(item.kcal).toBeCloseTo(handMeal.kcal, 6);
    expect(item.proteinG).toBeCloseTo(handMeal.proteinG, 6);
    expect(item.carbsG).toBeCloseTo(handMeal.carbsG, 6);
    expect(item.fatG).toBeCloseTo(handMeal.fatG, 6);
  });

  it("step 4 — logging water shows up in the day's water tally", async () => {
    const entry = await dashboardService.logWater(USER, GLASS_ML, "water", new Date());
    expect(entry.amountMl).toBe(GLASS_ML);
    expect(entry.beverageType).toBe("water");

    const rows = await db.select().from(schema.waterLogs).where(eq(schema.waterLogs.userId, USER));
    expect(rows).toHaveLength(1);
    expect(rows[0].amountMl).toBe(GLASS_ML);

    const overview = await waterService.getWaterOverview(USER, TIMEZONE);
    expect(overview.consumedMl).toBe(GLASS_ML);
    expect(overview.remainingMl).toBe(overview.goalMl - GLASS_ML);
  });

  it("step 5 — the dashboard ring matches the hand calculation", async () => {
    const data = await dashboardService.buildDashboard(USER, TIMEZONE);
    expect(data.needsOnboarding).toBe(false);
    expect(data.mealCount).toBe(1);

    expect(data.goalKcal).toBeCloseTo(hand.goalKcal, 6);
    expect(data.consumedKcal).toBeCloseTo(handMeal.kcal, 6);
    expect(data.remainingKcal).toBeCloseTo(hand.goalKcal - handMeal.kcal, 6);
    expect(data.progress).toBeCloseTo(Math.min(1, handMeal.kcal / hand.goalKcal), 6);
    expect(data.water.consumedMl).toBe(GLASS_ML);
  });

  it("step 6 — the numbers are stored as a snapshot, so later reference edits cannot rewrite history", async () => {
    const items = await db.select().from(schema.mealLogItems);
    expect(items).toHaveLength(1);
    expect(items[0].kcalSnapshot).toBeCloseTo(handMeal.kcal, 6);
    expect(items[0].proteinGSnapshot).toBeCloseTo(handMeal.proteinG, 6);
    expect(items[0].amountGrams).toBeCloseTo(handMeal.grams, 6);
  });
});
