/**
 * P2-T03 — the weekly Jalali meal plan (real SQLite database).
 *
 * These tests check the promise of the task: the plan's totals are the
 * reference foods' numbers, a swap costs about the same, a swap never
 * introduces an allergen, and the plan stays an intention — a real meal
 * never breaks it.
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

const dbPath = path.join(os.tmpdir(), `health-p2t03-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

type PlanModule = typeof import("./meal-plan-service");
type RecipeModule = typeof import("./recipe-service");
type MealModule = typeof import("./meal-service");
let planService: PlanModule;
let recipeService: RecipeModule;
let mealService: MealModule;
let sqlite: Database.Database;
let db: ReturnType<typeof drizzle<typeof schema>>;
let userId: string;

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

  userId = "user-p2t03";
  await db.insert(schema.users).values({
    id: userId,
    phone: "09120000003",
    passwordHash: "x",
  });
  // The profile row is where the user's own allergies live.
  await db.insert(schema.userProfiles).values({
    id: "profile-p2t03",
    userId,
    sexForFormula: "male",
    birthDate: "1991-08-03",
    heightCm: 175,
    activityLevel: "moderate",
  });

  planService = await import("./meal-plan-service");
  recipeService = await import("./recipe-service");
  mealService = await import("./meal-service");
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

/** Give the user a goal so the plan has a daily target to respect. */
async function giveGoal(goalKcal: number) {
  await db.insert(schema.userGoals).values({
    id: `goal-${goalKcal}`,
    userId,
    goalType: "maintain",
    activityLevel: "moderate",
    goalKcal,
    formulaVersion: "v1",
    effectiveFrom: new Date("2026-01-01T00:00:00Z"),
  });
}

describe("P2-T03 — the Jalali week", () => {
  it("always runs from Saturday to Friday", async () => {
    const week = await planService.getWeekPlan(userId, "2026-12-27");
    expect(week.startDate).toBe("2026-12-26");
    expect(week.endDate).toBe("2027-01-01");
    expect(week.days).toHaveLength(7);
    expect(week.days.map((d) => d.weekdayFa)).toEqual([
      "شنبه",
      "یک‌شنبه",
      "دوشنبه",
      "سه‌شنبه",
      "چهارشنبه",
      "پنج‌شنبه",
      "جمعه",
    ]);
  });

  it("gives the same week whichever day of it is asked for", async () => {
    const fromSunday = await planService.getWeekPlan(userId, "2026-12-27");
    const fromFriday = await planService.getWeekPlan(userId, "2027-01-01");
    expect(fromFriday.startDate).toBe(fromSunday.startDate);
    expect(fromFriday.days.map((d) => d.date)).toEqual(fromSunday.days.map((d) => d.date));
  });

  it("has no calorie target when the user has no goal", async () => {
    const week = await planService.getWeekPlan(userId, "2026-12-27");
    expect(week.hasCalorieTarget).toBe(false);
    expect(week.targetKcal).toBeNull();
    expect(week.days.every((d) => d.remainingKcal === null)).toBe(true);
  });

  it("uses the stored goal as the daily target once there is one", async () => {
    await giveGoal(2000);
    const week = await planService.getWeekPlan(userId, "2026-12-27");
    expect(week.hasCalorieTarget).toBe(true);
    expect(week.targetKcal).toBe(2000);
    expect(week.days[0].targetKcal).toBe(2000);
  });
});

describe("P2-T03 — the day's totals", () => {
  it("sums the planned servings of the day", async () => {
    const recipe = await recipeService.getRecipe("recipe_adasi");
    expect(recipe).not.toBeNull();

    await planService.addRecipeToPlan(userId, {
      plannedDate: "2026-12-26",
      mealType: "lunch",
      recipeId: "recipe_adasi",
    });
    await planService.addRecipeToPlan(userId, {
      plannedDate: "2026-12-26",
      mealType: "dinner",
      recipeId: "recipe_adasi",
      servings: 2,
    });

    const week = await planService.getWeekPlan(userId, "2026-12-26");
    const saturday = week.days[0];
    expect(saturday.entries).toHaveLength(2);
    // One «پرس» is one portion of the dish — the card's per-serving value.
    expect(saturday.totals.kcal).toBeCloseTo(recipe!.perServing.kcal * 3, 2);
    expect(saturday.totals.proteinG).toBeCloseTo(recipe!.perServing.proteinG * 3, 2);
  });

  it("reports the remaining energy of the day against the goal", async () => {
    const recipe = await recipeService.getRecipe("recipe_adasi");
    const week = await planService.getWeekPlan(userId, "2026-12-26");
    const saturday = week.days[0];
    expect(saturday.remainingKcal).toBeCloseTo(2000 - recipe!.perServing.kcal * 3, 2);
  });

  it("totals the whole week", async () => {
    const recipe = await recipeService.getRecipe("recipe_adasi");
    const week = await planService.getWeekPlan(userId, "2026-12-26");
    expect(week.totals.kcal).toBeCloseTo(recipe!.perServing.kcal * 3, 2);
  });

  it("uses the LIVE nutrition, not the stored snapshot", async () => {
    // Change the reference food so the recipe costs more, then check that the
    // plan follows the reference and not the snapshot taken earlier.
    const recipe = await recipeService.getRecipe("recipe_adasi");
    const before = recipe!.total.kcal;

    const [ingredient] = recipe!.ingredients;
    const row = sqlite
      .prepare("SELECT amount_per_100g FROM food_nutrients WHERE food_item_id = ? AND nutrient_key = 'energy_kcal'")
      .get(ingredient.foodItemId) as { amount_per_100g: number };
    sqlite
      .prepare("UPDATE food_nutrients SET amount_per_100g = ? WHERE food_item_id = ? AND nutrient_key = 'energy_kcal'")
      .run(row.amount_per_100g * 2, ingredient.foodItemId);

    const after = await recipeService.getRecipe("recipe_adasi");
    expect(after!.total.kcal).toBeGreaterThan(before);

    const week = await planService.getWeekPlan(userId, "2026-12-26");
    expect(week.days[0].totals.kcal).toBeCloseTo(after!.perServing.kcal * 3, 2);

    // Restore.
    sqlite
      .prepare("UPDATE food_nutrients SET amount_per_100g = ? WHERE food_item_id = ? AND nutrient_key = 'energy_kcal'")
      .run(row.amount_per_100g, ingredient.foodItemId);
  });
});

describe("P2-T03 — changing the serving count", () => {
  it("changes the servings and refreshes the snapshot", async () => {
    const added = await planService.addRecipeToPlan(userId, {
      plannedDate: "2026-12-27",
      mealType: "lunch",
      recipeId: "recipe_adasi",
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;

    const recipe = await recipeService.getRecipe("recipe_adasi");
    const result = await planService.updatePlanEntryServings(userId, added.value.id, 3);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.servings).toBe(3);
    expect(result.value.planned.kcal).toBeCloseTo(recipe!.perServing.kcal * 3, 2);
    expect(result.value.kcalSnapshot).toBeCloseTo(recipe!.perServing.kcal * 3, 2);
  });

  it("refuses a non-positive serving count", async () => {
    const added = await planService.addRecipeToPlan(userId, {
      plannedDate: "2026-12-28",
      mealType: "lunch",
      recipeId: "recipe_adasi",
    });
    if (!added.ok) return;
    const result = await planService.updatePlanEntryServings(userId, added.value.id, 0);
    expect(result.ok).toBe(false);
  });

  it("refuses another user's entry", async () => {
    const added = await planService.addRecipeToPlan(userId, {
      plannedDate: "2026-12-29",
      mealType: "lunch",
      recipeId: "recipe_adasi",
    });
    if (!added.ok) return;
    const result = await planService.updatePlanEntryServings("someone-else", added.value.id, 2);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("NOT_FOUND");
  });
});

describe("P2-T03 — the same-calorie swap", () => {
  it("offers candidates of about the same energy", async () => {
    const added = await planService.addRecipeToPlan(userId, {
      plannedDate: "2026-12-30",
      mealType: "lunch",
      recipeId: "recipe_adasi",
    });
    if (!added.ok) return;

    const result = await planService.getSwapCandidates(userId, added.value.id);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.candidates.length).toBeGreaterThan(0);
    const current = result.value.current.perServing.kcal;
    for (const candidate of result.value.candidates) {
      expect(Math.abs(candidate.kcalRatio - 1)).toBeLessThanOrEqual(0.1);
      expect(candidate.recipe.id).not.toBe(result.value.current.recipeId);
    }
    expect(Math.abs(current)).toBeGreaterThan(0);
  });

  it("makes the swap and keeps the slot", async () => {
    const added = await planService.addRecipeToPlan(userId, {
      plannedDate: "2026-12-30",
      mealType: "lunch",
      recipeId: "recipe_adasi",
    });
    if (!added.ok) return;

    const candidates = await planService.getSwapCandidates(userId, added.value.id);
    if (!candidates.ok) return;
    const target = candidates.value.candidates[0].recipe.id;

    const result = await planService.swapPlanEntry(userId, added.value.id, target);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.recipeId).toBe(target);
    expect(result.value.mealType).toBe("lunch");
    expect(result.value.plannedDate).toBe("2026-12-30");
  });

  it("keeps the day's total close after the swap", async () => {
    const before = await planService.getWeekPlan(userId, "2026-12-30");
    const day = before.days.find((d) => d.date === "2026-12-30");
    const entry = day?.entries[0];
    expect(entry).toBeDefined();
    if (!entry) return;

    const candidates = await planService.getSwapCandidates(userId, entry.id);
    if (!candidates.ok) return;

    await planService.swapPlanEntry(userId, entry.id, candidates.value.candidates[0].recipe.id);
    const after = await planService.getWeekPlan(userId, "2026-12-30");
    const afterDay = after.days.find((d) => d.date === "2026-12-30");
    const drift = Math.abs(afterDay!.totals.kcal - day!.totals.kcal) / day!.totals.kcal;
    expect(drift).toBeLessThanOrEqual(0.11);
  });

  it("never offers a candidate with one of the user's allergens", async () => {
    await db
      .update(schema.userProfiles)
      .set({ allergiesJson: JSON.stringify(["گلوتن"]) })
      .where(eq(schema.userProfiles.userId, userId));

    const added = await planService.addRecipeToPlan(userId, {
      plannedDate: "2027-01-01",
      mealType: "lunch",
      recipeId: "recipe_adasi",
    });
    if (!added.ok) return;

    const result = await planService.getSwapCandidates(userId, added.value.id);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    for (const candidate of result.value.candidates) {
      expect(candidate.recipe.allergens).not.toContain("gluten");
    }

    await db
      .update(schema.userProfiles)
      .set({ allergiesJson: null })
      .where(eq(schema.userProfiles.userId, userId));
  });

  it("refuses a swap that would introduce an allergen", async () => {
    await db
      .update(schema.userProfiles)
      .set({ allergiesJson: JSON.stringify(["گلوتن"]) })
      .where(eq(schema.userProfiles.userId, userId));

    const added = await planService.addRecipeToPlan(userId, {
      plannedDate: "2027-01-02",
      mealType: "lunch",
      recipeId: "recipe_adasi",
    });
    if (!added.ok) return;

    const library = await recipeService.listRecipes();
    const withGluten = library.find((r) => r.allergens.includes("gluten"));
    expect(withGluten).toBeDefined();
    if (!withGluten) return;

    const result = await planService.swapPlanEntry(userId, added.value.id, withGluten.id);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("ALLERGEN_CONFLICT");

    await db
      .update(schema.userProfiles)
      .set({ allergiesJson: null })
      .where(eq(schema.userProfiles.userId, userId));
  });
});

describe("P2-T03 — the allergy check of the plan", () => {
  it("names the conflicts of the week", async () => {
    await db
      .update(schema.userProfiles)
      .set({ allergiesJson: JSON.stringify(["گلوتن"]) })
      .where(eq(schema.userProfiles.userId, userId));

    const library = await recipeService.listRecipes();
    const withGluten = library.find((r) => r.allergens.includes("gluten"));
    expect(withGluten).toBeDefined();
    if (!withGluten) return;

    await planService.addRecipeToPlan(userId, {
      plannedDate: "2027-01-03",
      mealType: "lunch",
      recipeId: withGluten.id,
    });

    const week = await planService.getWeekPlan(userId, "2027-01-03");
    expect(week.allergenConflicts.length).toBeGreaterThan(0);
    expect(week.allergenConflicts[0].allergen).toBe("gluten");
    expect(week.allergenConflicts[0].recipeId).toBe(withGluten.id);

    await db
      .update(schema.userProfiles)
      .set({ allergiesJson: null })
      .where(eq(schema.userProfiles.userId, userId));
  });
});

describe("P2-T03 — the draft week", () => {
  it("fills seven days of three slots", async () => {
    const draft = await planService.generateWeekDraft(userId, "2026-12-27");
    expect(draft.entries).toHaveLength(21);
    expect(draft.startDate).toBe("2026-12-26");
    expect(draft.endDate).toBe("2027-01-01");
  });

  it("respects the user's goal as the daily target", async () => {
    const draft = await planService.generateWeekDraft(userId, "2026-12-27");
    expect(draft.hasCalorieTarget).toBe(true);
    expect(draft.targetKcal).toBe(2000);
  });

  it("never contains a recipe with one of the user's allergens", async () => {
    await db
      .update(schema.userProfiles)
      .set({ allergiesJson: JSON.stringify(["گلوتن"]) })
      .where(eq(schema.userProfiles.userId, userId));

    const draft = await planService.generateWeekDraft(userId, "2026-12-27");
    for (const entry of draft.entries) {
      const recipe = await recipeService.getRecipe(entry.recipeId);
      expect(recipe?.allergens ?? []).not.toContain("gluten");
    }

    await db
      .update(schema.userProfiles)
      .set({ allergiesJson: null })
      .where(eq(schema.userProfiles.userId, userId));
  });

  it("is not saved — the draft does not become the plan on its own", async () => {
    const draft = await planService.generateWeekDraft(userId, "2026-12-27");
    const week = await planService.getWeekPlan(userId, "2026-12-27");
    const plannedIds = new Set(
      week.days.flatMap((d) => d.entries.map((e) => e.id)),
    );
    // The draft exists, but the plan is unchanged until the user confirms.
    expect(draft.entries.length).toBeGreaterThan(0);
    expect(plannedIds.size).toBeLessThan(draft.entries.length);
  });

  it("becomes the plan only when the user confirms it", async () => {
    const draft = await planService.generateWeekDraft(userId, "2027-01-04");
    const saved = await planService.saveWeekDraft(
      userId,
      draft.entries.slice(0, 3).map((e) => ({
        plannedDate: e.plannedDate,
        mealType: e.mealType,
        recipeId: e.recipeId,
        servings: e.servings,
      })),
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.value.saved).toBe(3);

    const week = await planService.getWeekPlan(userId, "2027-01-04");
    const planned = week.days.flatMap((d) => d.entries).length;
    expect(planned).toBeGreaterThanOrEqual(3);
  });
});

describe("P2-T03 — the plan is an intention, not a record", () => {
  it("survives a real meal without an error and without changing the plan", async () => {
    const added = await planService.addRecipeToPlan(userId, {
      plannedDate: "2027-01-05",
      mealType: "lunch",
      recipeId: "recipe_adasi",
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;

    // The user actually eats something else at that slot.
    const logged = await recipeService.logRecipeAsMeal(userId, "recipe_fesenjan", {
      mealType: "lunch",
      loggedAt: "2027-01-05T09:00:00.000Z",
    });
    expect(logged.ok).toBe(true);
    if (!logged.ok) return;

    const week = await planService.getWeekPlan(userId, "2027-01-05");
    const day = week.days.find((d) => d.date === "2027-01-05");
    expect(day?.entries).toHaveLength(1);
    // The plan still says what it said; it never claims the meal was eaten.
    expect(day?.entries[0].status).toBe("planned");

    // And the real meal is in the meal log, untouched.
    const meals = await mealService.getMealsByDay(userId, "2027-01-05", "Asia/Tehran");
    expect(meals.some((m) => m.id === logged.value.id)).toBe(true);
  });

  it("does not let the real meal overwrite the plan row", async () => {
    const before = await db
      .select()
      .from(schema.mealPlanEntries)
      .where(
        and(
          eq(schema.mealPlanEntries.userId, userId),
          eq(schema.mealPlanEntries.plannedDate, "2027-01-05"),
        ),
      );
    await recipeService.logRecipeAsMeal(userId, "recipe_adasi", {
      mealType: "lunch",
      loggedAt: "2027-01-05T12:00:00.000Z",
    });
    const after = await db
      .select()
      .from(schema.mealPlanEntries)
      .where(
        and(
          eq(schema.mealPlanEntries.userId, userId),
          eq(schema.mealPlanEntries.plannedDate, "2027-01-05"),
        ),
      );
    expect(after.length).toBe(before.length);
    expect(after[0].recipeId).toBe(before[0].recipeId);
    expect(after[0].status).toBe("planned");
  });
});
