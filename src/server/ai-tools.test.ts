/**
 * P4-T02 — AI tools + confirmation flow tests (real SQLite database).
 *
 * Covers:
 * - the 12-tool registry (9 read, 3 write)
 * - read tools answering from real data (profile, dashboard, BMI screening
 *   note, energy snapshot, food search, recipe math, plans, progress)
 * - analyze_meal_image in simulated mode never claims a real analysis
 * - write tools create pending actions and NEVER write anything themselves
 * - confirm executes the write with the normal pipelines (kcal from the
 *   reference DB), reject writes nothing, cross-user access is denied,
 *   expired actions cannot be confirmed, failed executions are marked failed
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { eq } from "drizzle-orm";
import * as schema from "@/data/schema";
import { faSearchKey } from "@/lib/fa";

const dbPath = path.join(os.tmpdir(), `health-p4t02-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

type AiToolsModule = typeof import("./ai-tools");
let tools: AiToolsModule;
let sqlite: Database.Database;
let db: ReturnType<typeof drizzle<typeof schema>>;

const USER = "user_p4t02";
const OTHER = "user_p4t02_other";

const FOOD_ID = "food_p4t02_adas";
const RECIPE_ID = "recipe_p4t02_adas";

beforeAll(async () => {
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  migrate(drizzle(sqlite, { schema }), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  db = drizzle(sqlite, { schema });

  await db.insert(schema.users).values([
    { id: USER, phone: "+989120000201", timezone: "Asia/Tehran", locale: "fa" },
    { id: OTHER, phone: "+989120000202", timezone: "Asia/Tehran", locale: "fa" },
  ]);
  await db.insert(schema.userProfiles).values({
    id: "profile_p4t02",
    userId: USER,
    sexForFormula: "male",
    birthDate: "1990-03-15",
    heightCm: 178,
    currentWeightKg: 75,
    activityLevel: "light",
    consentHealthDataAt: new Date(),
  });
  await db.insert(schema.userGoals).values({
    id: "goal_p4t02",
    userId: USER,
    goalType: "maintain",
    activityLevel: "light",
    sessionsPerWeek: 2,
    estimatedBmr: 1680,
    estimatedTdee: 2280,
    goalKcal: 2280,
    formulaVersion: "v1",
    effectiveFrom: new Date(),
  });

  // A reference food with nutrients and a default portion.
  await db.insert(schema.foodItems).values({
    id: FOOD_ID,
    nameFa: "عدس‌پلو",
    nameEn: "Adas polo",
    searchKey: faSearchKey("عدس‌پلو"),
    category: "grain",
    preparationMethod: "cooked",
    verificationStatus: "verified",
  });
  for (const [nutrientKey, amount, unit] of [
    ["energy_kcal", 137.5, "kcal"],
    ["protein_g", 8.4, "g"],
    ["carbs_g", 36.4, "g"],
    ["fat_g", 3.1, "g"],
    ["fiber_g", 7.8, "g"],
  ] as const) {
    await db.insert(schema.foodNutrients).values({
      id: `nut_${nutrientKey}`,
      foodItemId: FOOD_ID,
      nutrientKey,
      amountPer100g: amount,
      unit,
    });
  }
  await db.insert(schema.foodPortions).values({
    id: "portion_p4t02_adas",
    foodItemId: FOOD_ID,
    unit: "serving",
    labelFa: "یک پرس",
    gramsPerUnit: 250,
    isDefault: true,
  });

  // A published recipe using that food.
  await db.insert(schema.recipes).values({
    id: RECIPE_ID,
    titleFa: "عدس‌پلو عبری",
    servings: 4,
    status: "published",
    sourceKind: "editorial",
  });
  await db.insert(schema.recipeIngredients).values({
    id: "ri_p4t02_1",
    recipeId: RECIPE_ID,
    foodItemId: FOOD_ID,
    ingredientNameFa: "عدس",
    amountGrams: 400,
    quantity: 1,
    unit: "g",
    sortOrder: 0,
  });

  tools = await import("./ai-tools");
});

afterAll(async () => {
  sqlite.close();
  fs.rmSync(dbPath, { force: true });
});

async function mealCount() {
  const rows = await db.select({ id: schema.mealLogs.id }).from(schema.mealLogs);
  return rows.length;
}

async function waterCount(userId: string) {
  const rows = await db.select({ id: schema.waterLogs.id }).from(schema.waterLogs).where(eq(schema.waterLogs.userId, userId));
  return rows.length;
}

async function planEntryCount(userId: string) {
  const rows = await db.select({ id: schema.mealPlanEntries.id }).from(schema.mealPlanEntries).where(eq(schema.mealPlanEntries.userId, userId));
  return rows.length;
}

/* ---------------------------------------------------------------- registry */

describe("P4-T02 AI tools — registry", () => {
  it("lists exactly the 12 spec 9.3 tools, 9 read and 3 write", () => {
    const list = tools.listAiTools();
    expect(list).toHaveLength(12);
    const ids = list.map((t) => t.id).sort();
    expect(ids).toEqual(
      [
        "analyze_meal_image",
        "calculate_bmi",
        "calculate_energy",
        "calculate_recipe",
        "create_meal_plan",
        "get_daily_summary",
        "get_progress",
        "get_user_profile",
        "get_workout_plan",
        "log_food",
        "log_water",
        "search_food",
      ].sort(),
    );
    const read = list.filter((t) => t.kind === "read");
    const write = list.filter((t) => t.kind === "write");
    expect(read).toHaveLength(9);
    expect(write.map((t) => t.id).sort()).toEqual(["create_meal_plan", "log_food", "log_water"]);
  });

  it("rejects unknown tool ids", async () => {
    const outcome = await tools.executeAiTool(USER, "no_such_tool", {});
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.code).toBe("UNKNOWN_TOOL");
  });
});

/* ---------------------------------------------------------------- read tools */

describe("P4-T02 AI tools — read tools", () => {
  it("get_user_profile returns the stored profile and goal snapshot", async () => {
    const outcome = await tools.executeAiTool(USER, "get_user_profile", {});
    expect(outcome.ok).toBe(true);
    const data = outcome.ok ? outcome.data : null;
    expect(data).toMatchObject({
      hasProfile: true,
      profile: { heightCm: 178, currentWeightKg: 75 },
      goal: { estimatedBmr: 1680, estimatedTdee: 2280, goalKcal: 2280, formulaVersion: "v1" },
    });
  });

  it("get_daily_summary answers from real data, not fabricated numbers", async () => {
    const outcome = await tools.executeAiTool(USER, "get_daily_summary", {});
    expect(outcome.ok).toBe(true);
    const data = outcome.ok ? outcome.data as Record<string, unknown> : null;
    expect(data).toMatchObject({ goalKcal: 2280, bmr: 1680, tdee: 2280 });
    expect(data?.needsOnboarding).toBe(false);
  });

  it("calculate_bmi uses the profile when no inputs are given and carries the screening note", async () => {
    const outcome = await tools.executeAiTool(USER, "calculate_bmi", {});
    expect(outcome.ok).toBe(true);
    const data = outcome.ok ? outcome.data as Record<string, unknown> : null;
    expect(data).toMatchObject({ weightKg: 75, heightCm: 178 });
    expect((data?.bmi as number)).toBeCloseTo(23.7, 1);
    expect(String(data?.note)).toContain("غربالگری");
  });

  it("calculate_bmi rejects nonsense inputs", async () => {
    const outcome = await tools.executeAiTool(USER, "calculate_bmi", { weightKg: -5, heightCm: 178 });
    expect(outcome.ok).toBe(false);
  });

  it("calculate_energy reads the stored goal snapshot", async () => {
    const outcome = await tools.executeAiTool(USER, "calculate_energy", {});
    expect(outcome.ok).toBe(true);
    expect(outcome.ok ? outcome.data : null).toMatchObject({
      bmr: 1680,
      tdee: 2280,
      goalKcal: 2280,
      source: "goal_snapshot",
    });
  });

  it("search_food returns real hits and never invents foods", async () => {
    const hit = await tools.executeAiTool(USER, "search_food", { query: "عدس‌پلو" });
    expect(hit.ok).toBe(true);
    const data = hit.ok ? hit.data as { results: Array<{ id: string }> } : null;
    expect(data?.results[0].id).toBe(FOOD_ID);

    const miss = await tools.executeAiTool(USER, "search_food", { query: "غذای ناموجود ابدی" });
    expect(miss.ok).toBe(true);
    expect((miss.ok ? miss.data as { count: number } : null)?.count).toBe(0);
  });

  it("search_food requires a query", async () => {
    const outcome = await tools.executeAiTool(USER, "search_food", {});
    expect(outcome.ok).toBe(false);
  });

  it("calculate_recipe scales nutrition from the reference database", async () => {
    const outcome = await tools.executeAiTool(USER, "calculate_recipe", { recipeId: RECIPE_ID, servings: 2 });
    expect(outcome.ok).toBe(true);
    const data = outcome.ok ? outcome.data as Record<string, unknown> : null;
    expect(data?.titleFa).toBe("عدس‌پلو عبری");
    // 400 g adas at 137.5 kcal/100g = 550 kcal total; 2 servings of 4 → 275 kcal
    expect((data?.perServing as { kcal: number }).kcal).toBeCloseTo(137.5, 1);
    expect((data?.forServings as { kcal: number }).kcal).toBeCloseTo(275, 1);
  });

  it("calculate_recipe reports NOT_FOUND for unknown recipes", async () => {
    const outcome = await tools.executeAiTool(USER, "calculate_recipe", { recipeId: "nope" });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.code).toBe("NOT_FOUND");
  });

  it("get_workout_plan lists the user's plans", async () => {
    const outcome = await tools.executeAiTool(USER, "get_workout_plan", {});
    expect(outcome.ok).toBe(true);
    expect(outcome.ok ? outcome.data : null).toMatchObject({ plans: [] });
  });

  it("get_progress returns weight and workout data", async () => {
    const outcome = await tools.executeAiTool(USER, "get_progress", {});
    expect(outcome.ok).toBe(true);
    const data = outcome.ok ? outcome.data as Record<string, unknown> : null;
    expect(data).toHaveProperty("weight");
    expect(data).toHaveProperty("weeklyVolume");
  });

  it("analyze_meal_image in simulated mode never claims a real analysis", async () => {
    const outcome = await tools.executeAiTool(USER, "analyze_meal_image", {
      imageBase64: "iVBORw0KGgo=",
      mimeType: "image/png",
    });
    expect(outcome.ok).toBe(true);
    const data = outcome.ok ? outcome.data as Record<string, unknown> : null;
    expect(data?.simulated).toBe(true);
    expect(data?.analysis).toBeNull();
    expect(String(data?.noteFa ?? "")).toContain("شبیه‌ساز");
  });
});

/* -------------------------------------------------------------- write tools */

describe("P4-T02 AI tools — write tools need confirmation", () => {
  it("log_food creates a pending action and writes nothing", async () => {
    const before = await mealCount();
    const outcome = await tools.executeAiTool(USER, "log_food", {
      description: "عدس‌پلو",
      amountGrams: 300,
      mealType: "lunch",
    });
    expect(outcome.ok).toBe(true);
    const data = outcome.ok ? outcome.data as { actionId: string; proposal: Record<string, unknown> } : null;
    expect(data?.actionId).toBeTruthy();
    expect(data?.proposal).toMatchObject({ foodItemId: FOOD_ID, nameFa: "عدس‌پلو", amountGrams: 300, mealType: "lunch" });
    // kcal estimate from the reference DB: 137.5 * 300 / 100 = 412.5 → 413
    expect(data?.proposal.kcalEstimate).toBe(413);
    expect(await mealCount()).toBe(before);

    const confirm = await tools.confirmAiAction(USER, data!.actionId, true);
    expect(confirm.ok).toBe(true);
    expect(confirm.ok ? confirm.action.status : "").toBe("confirmed");
    expect(await mealCount()).toBe(before + 1);
  });

  it("log_food uses the food's default portion when no amount is given", async () => {
    const outcome = await tools.executeAiTool(USER, "log_food", { description: "عدس‌پلو" });
    expect(outcome.ok).toBe(true);
    const data = outcome.ok ? outcome.data as { proposal: Record<string, unknown> } : null;
    expect(data?.proposal.amountGrams).toBe(250);
  });

  it("log_food never invents an unknown food", async () => {
    const before = await mealCount();
    const outcome = await tools.executeAiTool(USER, "log_food", { description: "غذایی که وجود ندارد" });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.code).toBe("NO_FOUND");
    expect(await mealCount()).toBe(before);
  });

  it("log_water proposes and only confirms writes", async () => {
    const before = await waterCount(USER);
    const outcome = await tools.executeAiTool(USER, "log_water", { amountMl: 250 });
    expect(outcome.ok).toBe(true);
    const data = outcome.ok ? outcome.data as { actionId: string } : null;
    expect(await waterCount(USER)).toBe(before);

    const confirm = await tools.confirmAiAction(USER, data!.actionId, true);
    expect(confirm.ok).toBe(true);
    const result = confirm.ok ? confirm.action.result as { water: { amountMl: number } } : null;
    expect(result?.water.amountMl).toBe(250);
    expect(await waterCount(USER)).toBe(before + 1);
  });

  it("log_water validates the amount", async () => {
    const outcome = await tools.executeAiTool(USER, "log_water", { amountMl: 0 });
    expect(outcome.ok).toBe(false);
  });

  it("create_meal_plan proposes validated entries and confirms writes", async () => {
    const before = await planEntryCount(USER);
    const outcome = await tools.executeAiTool(USER, "create_meal_plan", {
      entries: [{ recipeId: RECIPE_ID, plannedDate: "2026-12-30", mealType: "lunch", servings: 2 }],
    });
    expect(outcome.ok).toBe(true);
    const data = outcome.ok ? outcome.data as { actionId: string } : null;
    expect(await planEntryCount(USER)).toBe(before);

    const confirm = await tools.confirmAiAction(USER, data!.actionId, true);
    expect(confirm.ok).toBe(true);
    expect(confirm.ok ? confirm.action.status : "").toBe("confirmed");
    expect(await planEntryCount(USER)).toBe(before + 1);
  });

  it("create_meal_plan rejects invalid entries without writing", async () => {
    const before = await planEntryCount(USER);
    const bad = await tools.executeAiTool(USER, "create_meal_plan", {
      entries: [{ recipeId: RECIPE_ID, plannedDate: "not-a-date", mealType: "lunch" }],
    });
    expect(bad.ok).toBe(false);

    const unknownRecipe = await tools.executeAiTool(USER, "create_meal_plan", {
      entries: [{ recipeId: "nope", plannedDate: "2026-12-30", mealType: "lunch" }],
    });
    expect(unknownRecipe.ok).toBe(false);
    if (!unknownRecipe.ok) expect(unknownRecipe.code).toBe("NOT_FOUND");
    expect(await planEntryCount(USER)).toBe(before);
  });

  it("rejecting a proposal writes nothing", async () => {
    const before = await mealCount();
    const outcome = await tools.executeAiTool(USER, "log_food", { description: "عدس‌پلو", amountGrams: 200 });
    const data = outcome.ok ? outcome.data as { actionId: string } : null;
    const rejected = await tools.confirmAiAction(USER, data!.actionId, false);
    expect(rejected.ok).toBe(true);
    expect(rejected.ok ? rejected.action.status : "").toBe("rejected");
    expect(await mealCount()).toBe(before);
  });

  it("another user cannot confirm or even see the action", async () => {
    const outcome = await tools.executeAiTool(USER, "log_food", { description: "عدس‌پلو", amountGrams: 200 });
    const data = outcome.ok ? outcome.data as { actionId: string } : null;
    const cross = await tools.confirmAiAction(OTHER, data!.actionId, true);
    expect(cross.ok).toBe(false);
    if (!cross.ok) expect(cross.code).toBe("NOT_FOUND");
    // still pending and confirmable by the owner
    const own = await tools.confirmAiAction(USER, data!.actionId, true);
    expect(own.ok).toBe(true);
  });

  it("an action cannot be confirmed twice", async () => {
    const outcome = await tools.executeAiTool(USER, "log_water", { amountMl: 100 });
    const data = outcome.ok ? outcome.data as { actionId: string } : null;
    expect((await tools.confirmAiAction(USER, data!.actionId, true)).ok).toBe(true);
    const again = await tools.confirmAiAction(USER, data!.actionId, true);
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.code).toBe("ALREADY_RESOLVED");
  });

  it("expired actions are swept and cannot be confirmed", async () => {
    const outcome = await tools.executeAiTool(USER, "log_water", { amountMl: 100 });
    const data = outcome.ok ? outcome.data as { actionId: string } : null;
    // Force expiry by moving the deadline into the past.
    await db
      .update(schema.aiPendingActions)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.aiPendingActions.id, data!.actionId));
    const swept = await tools.expireStaleActions();
    expect(swept).toBeGreaterThanOrEqual(1);
    const confirm = await tools.confirmAiAction(USER, data!.actionId, true);
    expect(confirm.ok).toBe(false);
    if (!confirm.ok) expect(confirm.code).toBe("ACTION_EXPIRED");
  });

  it("a confirmed action whose draft is broken is marked failed, never re-run", async () => {
    const before = await mealCount();
    const outcome = await tools.executeAiTool(USER, "log_food", { description: "عدس‌پلو", amountGrams: 200 });
    const data = outcome.ok ? outcome.data as { actionId: string } : null;
    // Deactivate the referenced food before the user confirms (the meal
    // pipeline refuses inactive reference foods, and FKs stay intact).
    await db.update(schema.foodItems).set({ isActive: false }).where(eq(schema.foodItems.id, FOOD_ID));
    const confirm = await tools.confirmAiAction(USER, data!.actionId, true);
    expect(confirm.ok).toBe(true);
    expect(confirm.ok ? confirm.action.status : "").toBe("failed");
    const result = confirm.ok ? confirm.action.result as { code: string } : null;
    expect(result?.code).toBeTruthy();
    // No meal was written by the failed execution.
    expect(await mealCount()).toBe(before);
    // And it cannot be re-run.
    const again = await tools.confirmAiAction(USER, data!.actionId, true);
    expect(again.ok).toBe(false);
  });
});
