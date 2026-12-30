/**
 * P2-T02 — the recipe card's two actions, against a real SQLite database.
 *
 * The point of these tests is that the numbers come from the reference foods:
 * logging a recipe as a meal must produce the SAME kcal as the recipe card
 * shows, and adding it to the plan must snapshot that same number. A client
 * cannot push its own kcal in, because the API has no parameter for one.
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

const dbPath = path.join(os.tmpdir(), `health-p2t02-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

type RecipeModule = typeof import("./recipe-service");
type PlanModule = typeof import("./meal-plan-service");
type MealModule = typeof import("./meal-service");
let recipeService: RecipeModule;
let planService: PlanModule;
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

  userId = "user-p2t02";
  await db.insert(schema.users).values({
    id: userId,
    phone: "09120000002",
    passwordHash: "x",
  });

  recipeService = await import("./recipe-service");
  planService = await import("./meal-plan-service");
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

describe("P2-T02 — «ثبت به‌عنوان وعده»", () => {
  it("logs ONE PORTION of the recipe, whose kcal equals the card's per serving", async () => {
    const recipe = await recipeService.getRecipe("recipe_adasi");
    expect(recipe).not.toBeNull();
    // A «پرس» is one portion of the dish, not the whole recipe.
    const expectedKcal = recipe!.perServing.kcal;

    const result = await recipeService.logRecipeAsMeal(userId, "recipe_adasi", {
      mealType: "lunch",
      servings: 1,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.totals.kcal).toBeCloseTo(expectedKcal, 2);
    expect(result.value.source).toBe("recipe");
    expect(result.value.items.length).toBe(recipe!.ingredients.length);
  });

  it("scales the meal's kcal with the number of servings", async () => {
    const recipe = await recipeService.getRecipe("recipe_adasi");
    const result = await recipeService.logRecipeAsMeal(userId, "recipe_adasi", {
      mealType: "dinner",
      servings: 2,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.totals.kcal).toBeCloseTo(recipe!.perServing.kcal * 2, 2);
  });

  it("stores the meal's grams from the recipe, not from the client", async () => {
    const recipe = await recipeService.getRecipe("recipe_adasi");
    const result = await recipeService.logRecipeAsMeal(userId, "recipe_adasi", {
      mealType: "breakfast",
      servings: 1,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const rows = await db
      .select()
      .from(schema.mealLogItems)
      .where(eq(schema.mealLogItems.mealLogId, result.value.id));
    expect(rows.length).toBe(recipe!.ingredients.length);
    for (const row of rows) {
      const ingredient = recipe!.ingredients.find((i) => i.foodItemId === row.foodItemId);
      expect(ingredient).toBeDefined();
      // One portion of the dish: the whole recipe's grams divided by the
      // recipe's own serving count.
      expect(row.amountGrams).toBeCloseTo(ingredient!.amountGrams / recipe!.servings, 3);
    }
  });

  it("refuses an unknown meal slot", async () => {
    const result = await recipeService.logRecipeAsMeal(userId, "recipe_adasi", {
      mealType: "midnight",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("VALIDATION_ERROR");
  });

  it("logs one PORTION of the dish, not the whole recipe", async () => {
    // عدسی yields 4 servings; one «پرس» is a quarter of the dish's
    // ingredients and a quarter of its energy.
    const recipe = await recipeService.getRecipe("recipe_adasi");
    expect(recipe!.servings).toBe(4);

    const result = await recipeService.logRecipeAsMeal(userId, "recipe_adasi", {
      mealType: "lunch",
      servings: 1,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.totals.kcal).toBeCloseTo(recipe!.total.kcal / recipe!.servings, 2);
    expect(result.value.totals.kcal).toBeCloseTo(recipe!.perServing.kcal, 2);
    expect(result.value.totals.kcal).toBeLessThan(recipe!.total.kcal);
  });

  it("refuses a recipe that does not exist", async () => {
    const result = await recipeService.logRecipeAsMeal(userId, "recipe_nope", {
      mealType: "lunch",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("NOT_FOUND");
  });

  it("refuses a non-positive number of servings", async () => {
    const result = await recipeService.logRecipeAsMeal(userId, "recipe_adasi", {
      mealType: "lunch",
      servings: 0,
    });
    expect(result.ok).toBe(false);
  });
});

describe("P2-T02 — «افزودن به برنامه»", () => {
  it("adds the recipe to a day and slot with the recipe's kcal snapshot", async () => {
    const recipe = await recipeService.getRecipe("recipe_adasi");
    const result = await planService.addRecipeToPlan(userId, {
      plannedDate: "2026-03-14",
      mealType: "lunch",
      recipeId: "recipe_adasi",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // One portion of the dish, like the card shows.
    expect(result.value.kcalSnapshot).toBeCloseTo(recipe!.perServing.kcal, 2);
    expect(result.value.titleFa).toBe(recipe!.titleFa);
    expect(result.value.plannedDate).toBe("2026-03-14");
  });

  it("scales the snapshot with the number of servings", async () => {
    const recipe = await recipeService.getRecipe("recipe_adasi");
    const result = await planService.addRecipeToPlan(userId, {
      plannedDate: "2026-03-15",
      mealType: "dinner",
      recipeId: "recipe_adasi",
      servings: 2,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.kcalSnapshot).toBeCloseTo(recipe!.perServing.kcal * 2, 2);
  });

  it("keeps the plan of two days apart", async () => {
    await planService.addRecipeToPlan(userId, {
      plannedDate: "2026-03-14",
      mealType: "breakfast",
      recipeId: "recipe_adasi",
    });
    const entries = await planService.getPlanEntriesForDate(userId, "2026-03-14");
    expect(entries.length).toBeGreaterThanOrEqual(1);

    const otherDay = await planService.getPlanEntriesForDate(userId, "2026-03-20");
    expect(otherDay.length).toBe(0);
  });

  it("replaces the entry when the same recipe is added twice to one slot", async () => {
    await planService.addRecipeToPlan(userId, {
      plannedDate: "2026-03-16",
      mealType: "lunch",
      recipeId: "recipe_adasi",
      servings: 1,
    });
    await planService.addRecipeToPlan(userId, {
      plannedDate: "2026-03-16",
      mealType: "lunch",
      recipeId: "recipe_adasi",
      servings: 3,
    });
    const entries = await planService.getPlanEntriesForDate(userId, "2026-03-16");
    const forRecipe = entries.filter((e) => e.recipeId === "recipe_adasi");
    expect(forRecipe.length).toBe(1);
    expect(forRecipe[0].servings).toBe(3);
  });

  it("refuses an impossible date", async () => {
    const result = await planService.addRecipeToPlan(userId, {
      plannedDate: "2026-02-30",
      mealType: "lunch",
      recipeId: "recipe_adasi",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("VALIDATION_ERROR");
  });

  it("refuses an impossible meal slot", async () => {
    const result = await planService.addRecipeToPlan(userId, {
      plannedDate: "2026-03-14",
      mealType: "brunch",
      recipeId: "recipe_adasi",
    });
    expect(result.ok).toBe(false);
  });

  it("removes an entry the user no longer wants", async () => {
    const added = await planService.addRecipeToPlan(userId, {
      plannedDate: "2026-03-17",
      mealType: "lunch",
      recipeId: "recipe_adasi",
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;

    const removed = await planService.removePlanEntry(userId, added.value.id);
    expect(removed.ok).toBe(true);

    const entries = await planService.getPlanEntriesForDate(userId, "2026-03-17");
    expect(entries.find((e) => e.id === added.value.id)).toBeUndefined();
  });

  it("never lets one user remove another user's entry", async () => {
    const otherUserId = "user-p2t02-other";
    await db.insert(schema.users).values({
      id: otherUserId,
      phone: "09120000003",
      passwordHash: "x",
    });

    const added = await planService.addRecipeToPlan(userId, {
      plannedDate: "2026-03-18",
      mealType: "lunch",
      recipeId: "recipe_adasi",
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;

    const removed = await planService.removePlanEntry(otherUserId, added.value.id);
    expect(removed.ok).toBe(false);

    const stillThere = await db
      .select()
      .from(schema.mealPlanEntries)
      .where(eq(schema.mealPlanEntries.id, added.value.id));
    expect(stillThere.length).toBe(1);
  });
});

describe("P2-T02 — the plan does not become the record of what was eaten", () => {
  it("keeps the plan entry and the real meal side by side", async () => {
    const recipe = await recipeService.getRecipe("recipe_adasi");
    await planService.addRecipeToPlan(userId, {
      plannedDate: "2026-03-19",
      mealType: "lunch",
      recipeId: "recipe_adasi",
    });
    const logged = await recipeService.logRecipeAsMeal(userId, "recipe_adasi", {
      mealType: "lunch",
      loggedAt: "2026-03-19T12:00:00.000Z",
    });
    expect(logged.ok).toBe(true);
    if (!logged.ok) return;

    // The plan still says "planned" — it never pretends the meal was eaten.
    const entries = await planService.getPlanEntriesForDate(userId, "2026-03-19");
    expect(entries[0].status).toBe("planned");

    // And the real meal is in the meal log, with the reference kcal.
    const meals = await mealService.getMealsByDay(userId, "2026-03-19", "Asia/Tehran");
    const loggedMeal = meals.find((m) => m.id === logged.value.id);
    expect(loggedMeal).toBeDefined();
    expect(loggedMeal!.totals.kcal).toBeCloseTo(recipe!.perServing.kcal, 2);
  });

  it("does not create a second plan entry when the meal is logged again", async () => {
    const before = await db
      .select()
      .from(schema.mealPlanEntries)
      .where(
        and(eq(schema.mealPlanEntries.userId, userId), eq(schema.mealPlanEntries.plannedDate, "2026-03-19")),
      );
    await recipeService.logRecipeAsMeal(userId, "recipe_adasi", { mealType: "lunch" });
    const after = await db
      .select()
      .from(schema.mealPlanEntries)
      .where(
        and(eq(schema.mealPlanEntries.userId, userId), eq(schema.mealPlanEntries.plannedDate, "2026-03-19")),
      );
    expect(after.length).toBe(before.length);
  });
});
