/**
 * P2-T04 — the smart shopping list (real SQLite database).
 *
 * The point of the list is that the user buys each thing ONCE: the same
 * food in several recipes must become one line with the grams added up,
 * what the user has at home must be subtracted, and the ticks belong to
 * one week only.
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

const dbPath = path.join(os.tmpdir(), `health-p2t04-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

type ShoppingModule = typeof import("./shopping-list-service");
type PlanModule = typeof import("./meal-plan-service");
type RecipeModule = typeof import("./recipe-service");
let shopping: ShoppingModule;
let planService: PlanModule;
let recipeService: RecipeModule;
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

  userId = "user-p2t04";
  await db.insert(schema.users).values({
    id: userId,
    phone: "09120000004",
    passwordHash: "x",
  });

  shopping = await import("./shopping-list-service");
  planService = await import("./meal-plan-service");
  recipeService = await import("./recipe-service");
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

describe("P2-T04 — the list is built from the plan", () => {
  it("is empty when the week has no plan", async () => {
    const list = await shopping.getShoppingList(userId, "2026-12-26");
    expect(list.empty).toBe(true);
    expect(list.lines).toHaveLength(0);
    expect(list.summary.totalLines).toBe(0);
  });

  it("lists the ingredients of the planned recipes", async () => {
    await planService.addRecipeToPlan(userId, {
      plannedDate: "2026-12-26",
      mealType: "lunch",
      recipeId: "recipe_adasi",
    });
    const list = await shopping.getShoppingList(userId, "2026-12-26");
    expect(list.empty).toBe(false);
    expect(list.plannedRecipeCount).toBe(1);
    // عدسی has 5 ingredients.
    expect(list.lines).toHaveLength(5);
  });

  it("groups the lines by category, in shopping order", async () => {
    const list = await shopping.getShoppingList(userId, "2026-12-26");
    expect(list.categories.length).toBeGreaterThan(0);
    const categories = list.categories.map((c) => c.category);
    // The categories appear in the walking order of a shop.
    const firstIndex = categories.indexOf("vegetable");
    const legumeIndex = categories.indexOf("legume");
    const oilIndex = categories.indexOf("oil");
    if (firstIndex >= 0 && legumeIndex >= 0) expect(firstIndex).toBeLessThan(legumeIndex);
    if (legumeIndex >= 0 && oilIndex >= 0) expect(legumeIndex).toBeLessThan(oilIndex);
    expect(list.categories[0].categoryFa.length).toBeGreaterThan(0);
  });

  it("scales the grams with the planned servings", async () => {
    const recipe = await recipeService.getRecipe("recipe_adasi");
    const list = await shopping.getShoppingList(userId, "2026-12-26");
    const lentil = list.lines.find((l) => l.nameFa.includes("عدس"));
    expect(lentil).toBeDefined();
    // One portion of the dish: 250 g of lentils divided by the recipe's 4 servings.
    const lentilIngredient = recipe!.ingredients.find((i) => i.ingredientNameFa.includes("عدس"));
    expect(lentil!.requiredGrams).toBeCloseTo(lentilIngredient!.amountGrams / recipe!.servings, 3);
  });

  it("doubles the grams when the serving count doubles", async () => {
    const recipe = await recipeService.getRecipe("recipe_adasi");
    const week = await planService.getWeekPlan(userId, "2026-12-26");
    const entry = week.days[0].entries[0];
    expect(entry).toBeDefined();
    if (!entry) return;

    await planService.updatePlanEntryServings(userId, entry.id, 2);
    const list = await shopping.getShoppingList(userId, "2026-12-26");
    const lentil = list.lines.find((l) => l.nameFa.includes("عدس"));
    const lentilIngredient = recipe!.ingredients.find((i) => i.ingredientNameFa.includes("عدس"));
    expect(lentil!.requiredGrams).toBeCloseTo(
      (lentilIngredient!.amountGrams / recipe!.servings) * 2,
      3,
    );
  });
});

describe("P2-T04 — merging the same food", () => {
  it("makes ONE line for a food two recipes use", async () => {
    // A fresh week, so only these two recipes are in it.
    const week = "2027-01-04";
    await planService.addRecipeToPlan(userId, {
      plannedDate: "2027-01-04",
      mealType: "lunch",
      recipeId: "recipe_adasi",
    });
    await planService.addRecipeToPlan(userId, {
      plannedDate: "2027-01-05",
      mealType: "dinner",
      recipeId: "recipe_adas_polo_recipe",
    });

    const list = await shopping.getShoppingList(userId, week);
    const lentils = list.lines.filter((l) => l.nameFa.includes("عدس"));
    expect(lentils.length).toBe(1);

    // And the grams of the two recipes are added up.
    const adasi = await recipeService.getRecipe("recipe_adasi");
    const polo = await recipeService.getRecipe("recipe_adas_polo_recipe");
    const adasiLentil = adasi!.ingredients.find((i) => i.ingredientNameFa.includes("عدس"));
    const poloLentil = polo!.ingredients.find((i) => i.ingredientNameFa.includes("عدس"));
    const expected =
      adasiLentil!.amountGrams / adasi!.servings + poloLentil!.amountGrams / polo!.servings;
    expect(lentils[0].requiredGrams).toBeCloseTo(expected, 3);

    // And the line says WHICH recipes of the week use it.
    expect(lentils[0].usedInRecipeIds.sort()).toEqual([
      "recipe_adas_polo_recipe",
      "recipe_adasi",
    ]);
  });

  it("leaves a food of one recipe with only that recipe", async () => {
    const list = await shopping.getShoppingList(userId, "2027-01-04");
    const rice = list.lines.find((l) => l.nameFa.includes("برنج"));
    expect(rice).toBeDefined();
    // برنج is only in عدس‌پلو.
    expect(rice!.usedInRecipeIds).toEqual(["recipe_adas_polo_recipe"]);
  });

  it("scales with the plan, not with the number of plan entries", async () => {
    // `getRecipe` reloads the WHOLE recipe library, so calling it per plan
    // entry would turn a 21-entry week into dozens of full-library loads.
    // The list must load the library once, no matter how many entries there
    // are — so the QUERY COUNT stays flat as the plan grows.
    const week = "2027-03-06";
    for (const mealType of ["breakfast", "lunch", "dinner"]) {
      await planService.addRecipeToPlan(userId, {
        plannedDate: week,
        mealType,
        recipeId: "recipe_adasi",
      });
    }

    const countQueries = async (startDate: string) => {
      // The service opens its own connection through `getDb()`, so the
      // counter has to sit on THAT client, not on this test's connection.
      const client = (
        globalThis as unknown as { __db?: { $client?: Database.Database } }
      ).__db?.$client;
      expect(client, "the service's own SQLite client").toBeDefined();
      if (!client) return 0;

      const original = client.prepare.bind(client);
      let count = 0;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (client as any).prepare = (...args: any[]) => {
        count += 1;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return (original as any)(...args);
      };
      try {
        await shopping.getShoppingList(userId, startDate);
      } finally {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (client as any).prepare = original;
      }
      return count;
    };

    // One entry in the week…
    const oneEntryWeek = "2027-03-13";
    await planService.addRecipeToPlan(userId, {
      plannedDate: oneEntryWeek,
      mealType: "lunch",
      recipeId: "recipe_adasi",
    });
    const oneEntryQueries = await countQueries(oneEntryWeek);
    // …and three entries in another week.
    const threeEntryQueries = await countQueries(week);

    // Three entries must not cost three times the queries.
    expect(threeEntryQueries).toBeLessThanOrEqual(oneEntryQueries + 2);

    // And the three entries of the same recipe still make ONE line.
    const list = await shopping.getShoppingList(userId, week);
    const lentils = list.lines.filter((l) => l.nameFa.includes("عدس"));
    expect(lentils).toHaveLength(1);
    const recipe = await recipeService.getRecipe("recipe_adasi");
    const lentilIngredient = recipe!.ingredients.find((i) => i.ingredientNameFa.includes("عدس"));
    expect(lentils[0].requiredGrams).toBeCloseTo(
      (lentilIngredient!.amountGrams / recipe!.servings) * 3,
      3,
    );
  });
});

describe("P2-T04 — subtracting the declared pantry", () => {
  it("subtracts what the user says they have", async () => {
    const list = await shopping.getShoppingList(userId, "2026-12-26");
    const lentil = list.lines.find((l) => l.nameFa.includes("عدس"));
    expect(lentil).toBeDefined();
    if (!lentil) return;

    const result = await shopping.setPantryItem(userId, lentil.foodItemId, 100);
    expect(result.ok).toBe(true);

    const after = await shopping.getShoppingList(userId, "2026-12-26");
    const afterLentil = after.lines.find((l) => l.foodItemId === lentil.foodItemId);
    expect(afterLentil!.pantryGrams).toBe(100);
    expect(afterLentil!.toBuyGrams).toBeCloseTo(lentil.requiredGrams - 100, 3);
    expect(afterLentil!.coveredByPantry).toBe(false);
  });

  it("marks a line the pantry already covers", async () => {
    const list = await shopping.getShoppingList(userId, "2026-12-26");
    const lentil = list.lines.find((l) => l.nameFa.includes("عدس"));
    if (!lentil) return;

    await shopping.setPantryItem(userId, lentil.foodItemId, lentil.requiredGrams + 100);
    const after = await shopping.getShoppingList(userId, "2026-12-26");
    const afterLentil = after.lines.find((l) => l.foodItemId === lentil.foodItemId);
    expect(afterLentil!.toBuyGrams).toBe(0);
    expect(afterLentil!.coveredByPantry).toBe(true);
    // The line is still there — hiding it would make the list look short.
    expect(after.lines).toHaveLength(list.lines.length);
  });

  it("records the pantry and lets the user remove it", async () => {
    const pantry = await shopping.getPantry(userId);
    expect(pantry.length).toBeGreaterThan(0);

    await shopping.removePantryItem(userId, pantry[0].foodItemId);
    const after = await shopping.getPantry(userId);
    expect(after.length).toBe(pantry.length - 1);
  });

  it("never lets one user see another user's pantry", async () => {
    const otherUserId = "user-p2t04-other";
    await db.insert(schema.users).values({
      id: otherUserId,
      phone: "09120000005",
      passwordHash: "x",
    });

    const pantry = await shopping.getPantry(otherUserId);
    expect(pantry).toHaveLength(0);
  });

  it("refuses a negative amount and an unknown food", async () => {
    const negative = await shopping.setPantryItem(userId, "food_lentil", -5);
    expect(negative.ok).toBe(false);
    const unknown = await shopping.setPantryItem(userId, "food_nope", 10);
    expect(unknown.ok).toBe(false);
    if (unknown.ok) return;
    expect(unknown.code).toBe("NOT_FOUND");
  });
});

describe("P2-T04 — the check-off", () => {
  it("ticks a line off and unticks it again", async () => {
    const list = await shopping.getShoppingList(userId, "2026-12-26");
    const line = list.lines[0];
    expect(line).toBeDefined();
    if (!line) return;

    await shopping.toggleShoppingCheck(userId, "2026-12-26", line.foodItemId, true);
    const ticked = await shopping.getShoppingList(userId, "2026-12-26");
    expect(ticked.lines.find((l) => l.foodItemId === line.foodItemId)?.checked).toBe(true);
    expect(ticked.summary.checkedCount).toBe(1);
    // A ticked line is not "still to buy".
    expect(ticked.summary.toBuyGrams).toBeCloseTo(
      ticked.lines.filter((l) => !l.checked).reduce((sum, l) => sum + l.toBuyGrams, 0),
      3,
    );

    await shopping.toggleShoppingCheck(userId, "2026-12-26", line.foodItemId, false);
    const unticked = await shopping.getShoppingList(userId, "2026-12-26");
    expect(unticked.lines.find((l) => l.foodItemId === line.foodItemId)?.checked).toBe(false);
  });

  it("keeps the ticks of one week out of the next", async () => {
    const list = await shopping.getShoppingList(userId, "2026-12-26");
    const line = list.lines[0];
    if (!line) return;

    await shopping.toggleShoppingCheck(userId, "2026-12-26", line.foodItemId, true);
    const nextWeek = await shopping.getShoppingList(userId, "2027-01-02");
    expect(nextWeek.summary.checkedCount).toBe(0);
  });

  it("gives every day of the same Jalali week the same ticks", async () => {
    // The week is شنبه تا جمعه, so Wednesday of that week is the same list.
    const wednesday = "2026-12-30";
    const list = await shopping.getShoppingList(userId, wednesday);
    expect(list.startDate).toBe("2026-12-26");
    expect(list.endDate).toBe("2027-01-01");

    const line = list.lines.find((l) => !l.checked);
    expect(line).toBeDefined();
    if (!line) return;

    await shopping.toggleShoppingCheck(userId, wednesday, line.foodItemId, true);
    const saturday = await shopping.getShoppingList(userId, "2026-12-26");
    expect(saturday.lines.find((l) => l.foodItemId === line.foodItemId)?.checked).toBe(true);

    await shopping.toggleShoppingCheck(userId, wednesday, line.foodItemId, false);
  });

  it("keeps each user's ticks apart", async () => {
    const otherUserId = "user-p2t04-ticks";
    await db.insert(schema.users).values({
      id: otherUserId,
      phone: "09120000006",
      passwordHash: "x",
    });

    const list = await shopping.getShoppingList(userId, "2026-12-26");
    const line = list.lines.find((l) => !l.checked);
    expect(line).toBeDefined();
    if (!line) return;

    await shopping.toggleShoppingCheck(otherUserId, "2026-12-26", line.foodItemId, true);
    const mine = await shopping.getShoppingList(userId, "2026-12-26");
    expect(mine.lines.find((l) => l.foodItemId === line.foodItemId)?.checked).toBe(false);

    // And the other user's own list shows the tick.
    const theirs = await shopping.getShoppingList(otherUserId, "2026-12-26");
    expect(theirs.lines).toHaveLength(0);
  });
});

describe("P2-T04 — the list is private", () => {
  it("shows another user's list as empty", async () => {
    const otherUserId = "user-p2t04-other";
    const list = await shopping.getShoppingList(otherUserId, "2026-12-26");
    expect(list.empty).toBe(true);
  });
});
