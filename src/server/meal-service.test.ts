import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "@/data/schema";

/**
 * Meal logging integration tests (P1-T05).
 *
 * These run against a real temporary SQLite database with the reference seed
 * applied, because the whole point of the feature is that kcal/macros come
 * from the reference DB and the health engine — never from the client.
 */

const dbPath = path.join(os.tmpdir(), `health-t05-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

type MealModule = typeof import("./meal-service");
let mealService: MealModule;
let sqlite: Database.Database;

async function seedReferenceFoods() {
  const { seedFoods } = await import("@/data/food-seed-runner");
  await seedFoods(drizzle(sqlite, { schema }));
}

beforeAll(async () => {
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  migrate(drizzle(sqlite, { schema }), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  await seedTestUsers();
  await seedReferenceFoods();
  mealService = await import("./meal-service");
});

/** Users referenced by the meals (FK target) plus the food sources they point at. */
async function seedTestUsers() {
  const db = drizzle(sqlite, { schema });
  const { SOURCES } = await import("@/data/seed-data");
  for (const s of SOURCES) {
    await db.insert(schema.foodSources).values(s).onConflictDoNothing();
  }
  const ids = [
    "user_t05_test",
    "user_t05_days",
    "user_t05_edit",
    "user_t05_owner",
    "user_t05_other",
    "user_t05_delete",
    "user_t05_copy",
    "user_t05_owner2",
    "user_t05_stranger",
    "user_t05_atwater",
    "user_t05_noname",
  ];
  await db
    .insert(schema.users)
    .values(ids.map((id) => ({ id, timezone: "Asia/Tehran", locale: "fa" })))
    .onConflictDoNothing();
}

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

const USER = "user_t05_test";

describe("createMeal (P1-T05)", () => {
  it("computes kcal from the reference DB, not from the client", async () => {
    // چلو سفید = 155 kcal / 100 g. 1 cup = 160 g → 248 kcal.
    const result = await mealService.createMeal(USER, {
      mealType: "lunch",
      items: [{ foodItemId: "food_chelo_white", quantity: 1, unit: "cup", amountGrams: 160 }],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.items).toHaveLength(1);
    expect(result.value.items[0].amountGrams).toBeCloseTo(160, 1);
    expect(result.value.items[0].kcal).toBeCloseTo(248, 0);
    expect(result.value.totals.kcal).toBeCloseTo(248, 0);
  });

  it("converts a quantity of units into grams using the food's own table", async () => {
    const result = await mealService.createMeal(USER, {
      mealType: "dinner",
      items: [{ foodItemId: "food_chelo_white", quantity: 2, unit: "cup", amountGrams: 320 }],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.items[0].amountGrams).toBeCloseTo(320, 1);
    expect(result.value.items[0].kcal).toBeCloseTo(496, 0);
  });

  it("accepts plain grams", async () => {
    const result = await mealService.createMeal(USER, {
      mealType: "breakfast",
      items: [{ foodItemId: "food_chelo_white", quantity: 200, unit: "g", amountGrams: 200 }],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.items[0].amountGrams).toBeCloseTo(200, 1);
    expect(result.value.items[0].kcal).toBeCloseTo(310, 0);
  });

  it("rejects a unit that is not defined for this food", async () => {
    const result = await mealService.createMeal(USER, {
      mealType: "lunch",
      items: [{ foodItemId: "food_chelo_white", quantity: 1, unit: "scoop", amountGrams: 100 }],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("UNIT_NOT_ALLOWED");
  });

  it("rejects an unknown food", async () => {
    const result = await mealService.createMeal(USER, {
      mealType: "lunch",
      items: [{ foodItemId: "food_does_not_exist", quantity: 1, unit: "g", amountGrams: 100 }],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("FOOD_NOT_FOUND");
  });

  it("rejects a meal with no items", async () => {
    const result = await mealService.createMeal(USER, { mealType: "lunch", items: [] });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("VALIDATION_ERROR");
  });

  it("keeps raw and cooked rice as separate items with their own numbers", async () => {
    const raw = await mealService.createMeal(USER, {
      mealType: "lunch",
      items: [{ foodItemId: "food_rice_white_raw", quantity: 100, unit: "g", amountGrams: 100 }],
    });
    const cooked = await mealService.createMeal(USER, {
      mealType: "lunch",
      items: [{ foodItemId: "food_chelo_white", quantity: 100, unit: "g", amountGrams: 100 }],
    });
    expect(raw.ok && cooked.ok).toBe(true);
    if (!raw.ok || !cooked.ok) return;
    expect(raw.value.items[0].kcal).toBeGreaterThan(cooked.value.items[0].kcal);
  });

  it("stores a free-text item without inventing nutrition numbers", async () => {
    const result = await mealService.createMeal(USER, {
      mealType: "other",
      items: [{ customNameFa: "غذای خانگی", quantity: 1, unit: "g", amountGrams: 200 }],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.items[0].kcal).toBe(0);
    expect(result.value.items[0].nameFa).toBe("غذای خانگی");
  });

  it("sums the totals of several items", async () => {
    const result = await mealService.createMeal(USER, {
      mealType: "lunch",
      items: [
        { foodItemId: "food_chelo_white", quantity: 100, unit: "g", amountGrams: 100 },
        { foodItemId: "food_chelo_white", quantity: 100, unit: "g", amountGrams: 100 },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.totals.kcal).toBeCloseTo(310, 0);
  });
});

describe("read, update and delete meals", () => {
  it("returns the meals of the requested day only", async () => {
    const user = "user_t05_days";
    await mealService.createMeal(user, {
      mealType: "lunch",
      loggedAt: "2026-12-27T09:00:00.000Z",
      items: [{ foodItemId: "food_chelo_white", quantity: 100, unit: "g", amountGrams: 100 }],
    });
    const day = await mealService.getMealsByDay(user, "2026-12-27", "Asia/Tehran");
    expect(day).toHaveLength(1);
    const other = await mealService.getMealsByDay(user, "2026-12-28", "Asia/Tehran");
    expect(other).toHaveLength(0);
  });

  it("recomputes the numbers when a meal is edited", async () => {
    const user = "user_t05_edit";
    const created = await mealService.createMeal(user, {
      mealType: "lunch",
      items: [{ foodItemId: "food_chelo_white", quantity: 100, unit: "g", amountGrams: 100 }],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const updated = await mealService.updateMeal(user, created.value.id, {
      mealType: "dinner",
      items: [{ foodItemId: "food_chelo_white", quantity: 200, unit: "g", amountGrams: 200 }],
    });
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(updated.value.mealType).toBe("dinner");
    expect(updated.value.items).toHaveLength(1);
    expect(updated.value.totals.kcal).toBeCloseTo(310, 0);
  });

  it("does not let one user read or edit another user's meal", async () => {
    const owner = "user_t05_owner";
    const other = "user_t05_other";
    const created = await mealService.createMeal(owner, {
      mealType: "lunch",
      items: [{ foodItemId: "food_chelo_white", quantity: 100, unit: "g", amountGrams: 100 }],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const stolen = await mealService.updateMeal(other, created.value.id, {
      mealType: "dinner",
      items: [{ foodItemId: "food_chelo_white", quantity: 100, unit: "g", amountGrams: 100 }],
    });
    expect(stolen.ok).toBe(false);

    const removed = await mealService.deleteMeal(other, created.value.id);
    expect(removed.ok).toBe(false);
  });

  it("deletes a meal and its items", async () => {
    const user = "user_t05_delete";
    const created = await mealService.createMeal(user, {
      mealType: "lunch",
      items: [{ foodItemId: "food_chelo_white", quantity: 100, unit: "g", amountGrams: 100 }],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const removed = await mealService.deleteMeal(user, created.value.id);
    expect(removed.ok).toBe(true);
    const days = await mealService.getMealsByDay(user, new Date().toISOString().slice(0, 10), "Asia/Tehran");
    expect(days.find((m) => m.id === created.value.id)).toBeUndefined();
  });

  it("copies one day of meals to another day", async () => {
    const user = "user_t05_copy";
    await mealService.createMeal(user, {
      mealType: "lunch",
      loggedAt: "2026-12-26T09:00:00.000Z",
      items: [{ foodItemId: "food_chelo_white", quantity: 100, unit: "g", amountGrams: 100 }],
    });
    const copied = await mealService.copyMeals(user, "2026-12-26", "2026-12-27", "Asia/Tehran");
    expect(copied.ok).toBe(true);
    if (!copied.ok) return;
    expect(copied.value.copied).toBe(1);
    expect(copied.value.meals[0].totals.kcal).toBeCloseTo(155, 0);
  });
});

describe("user foods stay private (P1-T05)", () => {
  it("creates a user food that only its owner can see", async () => {
    const owner = "user_t05_owner2";
    const created = await mealService.createUserFood(owner, {
      nameFa: "آش رشته خانگی",
      kcalPer100g: 90,
      proteinPer100g: 3,
      carbsPer100g: 15,
      fatPer100g: 1.5,
      fiberPer100g: 2,
      portions: [{ unit: "bowl", labelFa: "کاسه", gramsPerUnit: 350 }],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const ownerMeals = await mealService.createMeal(owner, {
      mealType: "dinner",
      items: [{ foodItemId: created.value.id, quantity: 1, unit: "bowl", amountGrams: 350 }],
    });
    expect(ownerMeals.ok).toBe(true);
    if (!ownerMeals.ok) return;
    expect(ownerMeals.value.items[0].kcal).toBeCloseTo(315, 0);

    const strangerMeals = await mealService.createMeal("user_t05_stranger", {
      mealType: "dinner",
      items: [{ foodItemId: created.value.id, quantity: 1, unit: "bowl", amountGrams: 350 }],
    });
    expect(strangerMeals.ok).toBe(false);
    if (strangerMeals.ok) return;
    expect(strangerMeals.code).toBe("FOOD_NOT_FOUND");
  });

  it("rejects nutrition numbers that contradict the Atwater factors", async () => {
    const result = await mealService.createUserFood("user_t05_atwater", {
      nameFa: "عدد غیرمنطقی",
      kcalPer100g: 500,
      proteinPer100g: 1,
      carbsPer100g: 1,
      fatPer100g: 1,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("VALIDATION_ERROR");
  });

  it("requires a name", async () => {
    const result = await mealService.createUserFood("user_t05_noname", { nameFa: "  " });
    expect(result.ok).toBe(false);
  });
});
