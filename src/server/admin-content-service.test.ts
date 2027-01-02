/**
 * P6-T04 — admin content management service against a real migrated SQLite DB.
 * Covers recipe CRUD with automatic nutrition computation, expert
 * verification and publish gating; exercise CRUD with mandatory media
 * licensing; workout-plan template CRUD; and the audit trail.
 */
import { beforeAll, describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "@/data/schema";
import {
  computeRecipeNutrition,
  createAdminExercise,
  createAdminRecipe,
  createAdminWorkoutPlan,
  deactivateAdminWorkoutPlan,
  getAdminExercise,
  getAdminRecipe,
  getAdminWorkoutPlan,
  listAdminExercises,
  listAdminRecipes,
  listAdminWorkoutPlans,
  setAdminExerciseStatus,
  setAdminRecipeStatus,
  updateAdminExercise,
  updateAdminRecipe,
  updateAdminWorkoutPlan,
  verifyAdminExercise,
  verifyAdminRecipe,
} from "@/server/admin-content-service";
import { listAuditLogs } from "@/server/admin-audit";
import { AdminInputError } from "@/server/admin-users-service";

const dbPath = path.join(os.tmpdir(), `health-p6t04-content-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

let db: ReturnType<typeof drizzle<typeof schema>>;
let sqlite: Database.Database;

beforeAll(async () => {
  delete (globalThis as unknown as { __db?: unknown }).__db;
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });

  await db.insert(schema.users).values([{ id: "admin-1", email: "a@example.com", status: "active" }]);
  await db.insert(schema.foodItems).values([
    { id: "food-rice", nameFa: "برنج", category: "grain", searchKey: "برنج" },
    { id: "food-lentil", nameFa: "عدس", category: "legume", searchKey: "عدس" },
  ]);
  await db.insert(schema.foodNutrients).values([
    { id: "n1", foodItemId: "food-rice", nutrientKey: "energy_kcal", amountPer100g: 350, unit: "kcal" },
    { id: "n2", foodItemId: "food-rice", nutrientKey: "protein_g", amountPer100g: 7, unit: "g" },
    { id: "n3", foodItemId: "food-rice", nutrientKey: "carbs_g", amountPer100g: 75, unit: "g" },
    { id: "n4", foodItemId: "food-rice", nutrientKey: "fat_g", amountPer100g: 2.5, unit: "g" },
    { id: "n5", foodItemId: "food-lentil", nutrientKey: "energy_kcal", amountPer100g: 120, unit: "kcal" },
    { id: "n6", foodItemId: "food-lentil", nutrientKey: "protein_g", amountPer100g: 9, unit: "g" },
    { id: "n7", foodItemId: "food-lentil", nutrientKey: "carbs_g", amountPer100g: 20, unit: "g" },
    { id: "n8", foodItemId: "food-lentil", nutrientKey: "fat_g", amountPer100g: 0.5, unit: "g" },
  ]);
});

describe("P6-T04 admin content service", () => {
  it("computes nutrition automatically from mapped reference foods", async () => {
    const res = await createAdminRecipe(
      {
        titleFa: "پلو با عدس",
        servings: 4,
        ingredients: [
          { foodItemId: "food-rice", ingredientNameFa: "برنج", amountGrams: 400 },
          { foodItemId: "food-lentil", ingredientNameFa: "عدس", amountGrams: 200 },
        ],
        steps: [{ stepOrder: 1, bodyFa: "پخت" }],
      },
      "admin-1",
    );
    if (!res) throw new Error("create failed");
    const recipe = res.recipe!;
    expect(recipe.nutrition.computedFromMappedFoods).toBe(true);
    expect(recipe.nutrition.kcalPerServing).toBeCloseTo(410, 1);
    expect(recipe.nutrition.proteinGPerServing).toBeCloseTo(11.5, 1);
    expect(recipe.ingredients).toHaveLength(2);
    expect(recipe.steps).toHaveLength(1);
  });

  it("rejects a recipe with an unknown food mapping", async () => {
    await expect(
      createAdminRecipe(
        { titleFa: "رسپی ناقص", ingredients: [{ foodItemId: "food-nope", ingredientNameFa: "x", amountGrams: 10 }] },
        "admin-1",
      ),
    ).rejects.toBeInstanceOf(AdminInputError);
  });

  it("rejects a recipe without title and validates servings/status", async () => {
    await expect(createAdminRecipe({ titleFa: "" }, "admin-1")).rejects.toBeInstanceOf(AdminInputError);
    await expect(createAdminRecipe({ titleFa: "x", servings: 0 }, "admin-1")).rejects.toBeInstanceOf(AdminInputError);
    await expect(createAdminRecipe({ titleFa: "x", status: "bogus" }, "admin-1")).rejects.toBeInstanceOf(AdminInputError);
  });

  it("computeRecipeNutrition returns unmapped nutrition correctly", () => {
    const n = computeRecipeNutrition(
      [{ foodItemId: "food-rice", amountGrams: 100 }],
      { "food-rice": { energy_kcal: 350, protein_g: 7, carbs_g: 75, fat_g: 2.5 } },
      2,
    );
    expect(n.kcalPerServing).toBe(175);
    expect(n.proteinGPerServing).toBe(3.5);
    expect(n.computedFromMappedFoods).toBe(true);
    const empty = computeRecipeNutrition([], {}, 2);
    expect(empty.computedFromMappedFoods).toBe(false);
    expect(empty.kcalPerServing).toBe(0);
  });

  it("updates a recipe and recomputes nutrition", async () => {
    const created = await createAdminRecipe(
      { titleFa: "غذا ویرایش", servings: 2, ingredients: [{ foodItemId: "food-rice", ingredientNameFa: "برنج", amountGrams: 200 }] },
      "admin-1",
    );
    const res = await updateAdminRecipe(
      created.recipe!.id,
      { titleFa: "غذا ویرایش‌شده", servings: 4, ingredients: [{ foodItemId: "food-lentil", ingredientNameFa: "عدس", amountGrams: 400 }] },
      "admin-1",
    );
    if (!res) throw new Error("update failed");
    const recipe = res.recipe!;
    expect(recipe.titleFa).toBe("غذا ویرایش‌شده");
    expect(recipe.servings).toBe(4);
    expect(recipe.nutrition.kcalPerServing).toBe(120);
    expect(recipe.ingredients[0].foodItemId).toBe("food-lentil");
  });

  it("verifies a recipe and gates publishing on verification", async () => {
    const created = await createAdminRecipe({ titleFa: "غذا منتشر" }, "admin-1");
    const id = created.recipe!.id;

    await expect(setAdminRecipeStatus(id, "published", "admin-1")).rejects.toBeInstanceOf(AdminInputError);

    const verified = await verifyAdminRecipe(id, "admin-1");
    if (!verified) throw new Error("verify failed");
    expect(verified.verifiedBy).toBe("admin-1");

    const published = await setAdminRecipeStatus(id, "published", "admin-1");
    if (!published) throw new Error("publish failed");
    expect(published.status).toBe("published");
    const detail = await getAdminRecipe(id);
    expect(detail!.verifiedBy).toBe("admin-1");

    const archived = await setAdminRecipeStatus(id, "archived", "admin-1");
    if (!archived) throw new Error("archive failed");
    expect(archived.status).toBe("archived");
    await expect(setAdminRecipeStatus(id, "bogus", "admin-1")).rejects.toBeInstanceOf(AdminInputError);
  });

  it("lists recipes with filters and excludes archived by default", async () => {
    const a = await createAdminRecipe({ titleFa: "برنج سفید" }, "admin-1");
    const b = await createAdminRecipe({ titleFa: "عدد پخته" }, "admin-1");
    await setAdminRecipeStatus(b.recipe!.id, "archived", "admin-1");

    const all = await listAdminRecipes({});
    expect(all.total).toBeGreaterThanOrEqual(2);
    expect(all.recipes.some((r) => r.id === b.recipe!.id)).toBe(false);

    const searched = await listAdminRecipes({ search: "برنج" });
    expect(searched.recipes.every((r) => r.titleFa.includes("برنج"))).toBe(true);
    const withArchived = await listAdminRecipes({ includeArchived: true });
    expect(withArchived.recipes.some((r) => r.id === b.recipe!.id)).toBe(true);
    const byStatus = await listAdminRecipes({ status: "draft" });
    expect(byStatus.recipes.every((r) => r.status === "draft")).toBe(true);
    expect(a.recipe!.id).toBeDefined();
  });

  it("creates an exercise with licensed media (license is mandatory)", async () => {
    const res = await createAdminExercise(
      {
        nameFa: "ضغط استخوان",
        category: "strength",
        primaryMuscle: "chest",
        difficulty: "beginner",
        media: [{ mediaType: "image", url: "https://example.com/x.jpg", licenseNote: "cc-by-4.0", licenseSource: "openverse" }],
      },
      "admin-1",
    );
    const exercise = res.exercise!;
    expect(exercise.nameFa).toBe("ضغط استخوان");
    expect(exercise.status).toBe("draft");
    expect(exercise.media).toHaveLength(1);
    expect(exercise.media[0].licenseNote).toBe("cc-by-4.0");
  });

  it("rejects media without a license note and validates fields", async () => {
    await expect(
      createAdminExercise({ nameFa: "بد", media: [{ mediaType: "image", url: "u", licenseNote: "" }] }, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);
    await expect(
      createAdminExercise({ nameFa: "بد", category: "bogus" }, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);
    await expect(createAdminExercise({ nameFa: "بد", difficulty: "nope" }, "admin-1")).rejects.toBeInstanceOf(AdminInputError);
    await expect(createAdminExercise({ nameFa: "" }, "admin-1")).rejects.toBeInstanceOf(AdminInputError);
  });

  it("verifies an exercise and gates publishing on verification", async () => {
    const created = await createAdminExercise({ nameFa: "پرش آوری" }, "admin-1");
    const id = created.exercise!.id;
    await expect(setAdminExerciseStatus(id, "published", "admin-1")).rejects.toBeInstanceOf(AdminInputError);
    await verifyAdminExercise(id, "admin-1");
    const published = await setAdminExerciseStatus(id, "published", "admin-1");
    if (!published) throw new Error("publish failed");
    expect(published.status).toBe("published");
    const detail = await getAdminExercise(id);
    expect(detail!.verifiedBy).toBe("admin-1");
  });

  it("updates an exercise and replaces media", async () => {
    const created = await createAdminExercise(
      { nameFa: "حرکت ویرایش", media: [{ mediaType: "image", url: "u1", licenseNote: "cc0" }] },
      "admin-1",
    );
    const res = await updateAdminExercise(
      created.exercise!.id,
      {
        nameFa: "حرکت ویرایش‌شده",
        instructionsFa: "توضیح جدید",
        media: [{ mediaType: "video", url: "u2", licenseNote: "cc-by-sa-4.0", durationSeconds: 45 }],
      },
      "admin-1",
    );
    if (!res) throw new Error("update failed");
    const exercise = res.exercise!;
    expect(exercise.nameFa).toBe("حرکت ویرایش‌شده");
    expect(exercise.instructionsFa).toBe("توضیح جدید");
    expect(exercise.media).toHaveLength(1);
    expect(exercise.media[0].mediaType).toBe("video");
  });

  it("lists exercises with filters", async () => {
    await createAdminExercise({ nameFa: "جستجوی ناشد", category: "cardio", difficulty: "advanced" }, "admin-1");
    const byCat = await listAdminExercises({ category: "cardio" });
    expect(byCat.exercises.every((x) => x.category === "cardio")).toBe(true);
    const byDiff = await listAdminExercises({ difficulty: "advanced" });
    expect(byDiff.exercises.every((x) => x.difficulty === "advanced")).toBe(true);
    const searched = await listAdminExercises({ search: "ناشد" });
    expect(searched.exercises.length).toBe(1);
  });

  it("creates a workout plan template with planned exercises", async () => {
    const ex = await createAdminExercise({ nameFa: "حرکت برنامه" }, "admin-1");
    const res = await createAdminWorkoutPlan(
      {
        titleFa: "برنامه یکشنبه",
        goalType: "strength",
        level: "beginner",
        exercises: [
          { exerciseId: ex.exercise!.id, weekDayCode: "sat", targetSets: 3, targetReps: 10 },
          { exerciseId: ex.exercise!.id, weekDayCode: "mon", targetSets: 4, targetReps: 8 },
        ],
      },
      "admin-1",
    );
    const plan = res.plan!;
    expect(plan.isTemplate).toBe(true);
    expect(plan.exercises).toHaveLength(2);
    const sat = plan.exercises.find((e) => e.weekDayCode === "sat")!;
    expect(sat.targetSets).toBe(3);
    const mon = plan.exercises.find((e) => e.weekDayCode === "mon")!;
    expect(mon.targetSets).toBe(4);
  });

  it("validates plan days and exercise existence", async () => {
    const ex = await createAdminExercise({ nameFa: "حرکت اعتبار" }, "admin-1");
    await expect(
      createAdminWorkoutPlan({ titleFa: "برنامه نامعتبر", exercises: [{ exerciseId: ex.exercise!.id, weekDayCode: "nope" }] }, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);
    await expect(
      createAdminWorkoutPlan({ titleFa: "برنامه نامعتبر", exercises: [{ exerciseId: "ex-nope", weekDayCode: "sat" }] }, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);
    await expect(createAdminWorkoutPlan({ titleFa: "" }, "admin-1")).rejects.toBeInstanceOf(AdminInputError);
  });

  it("updates a plan and soft-deactivates it", async () => {
    const ex = await createAdminExercise({ nameFa: "حرکت برنامه۲" }, "admin-1");
    const created = await createAdminWorkoutPlan(
      { titleFa: "برنامه به‌روز", exercises: [{ exerciseId: ex.exercise!.id, weekDayCode: "tue" }] },
      "admin-1",
    );
    const id = created.plan!.id;
    const updated = await updateAdminWorkoutPlan(id, { titleFa: "برنامه به‌روز‌شده", goalType: "cardio" }, "admin-1");
    if (!updated) throw new Error("plan update failed");
    expect(updated.plan!.titleFa).toBe("برنامه به‌روز‌شده");
    expect(updated.plan!.goalType).toBe("cardio");

    const deact = await deactivateAdminWorkoutPlan(id, "admin-1");
    if (!deact) throw new Error("deactivate failed");
    expect(deact.isActive).toBe(false);
    const listed = await listAdminWorkoutPlans({ includeInactive: true });
    const found = listed.plans.find((p) => p.id === id);
    if (!found) throw new Error("plan missing");
    expect(found.isActive).toBe(false);
  });

  it("writes audit entries for recipes, exercises and plans", async () => {
    const logs = await listAuditLogs(["security.audit.view"], { limit: 300 });
    const actions = logs.map((l) => l.action);
    expect(actions).toContain("recipe.create");
    expect(actions).toContain("recipe.update");
    expect(actions).toContain("recipe.verify");
    expect(actions).toContain("recipe.publish");
    expect(actions).toContain("exercise.create");
    expect(actions).toContain("exercise.verify");
    expect(actions).toContain("exercise.publish");
    expect(actions).toContain("workout_plan.create");
    expect(actions).toContain("workout_plan.update");
    expect(actions).toContain("workout_plan.deactivate");
  });

  it("returns null for unknown entities", async () => {
    expect(await getAdminRecipe("nope")).toBeNull();
    expect(await updateAdminRecipe("nope", { titleFa: "x" }, "admin-1")).toBeNull();
    expect(await getAdminExercise("nope")).toBeNull();
    expect(await verifyAdminExercise("nope", "admin-1")).toBeNull();
    expect(await verifyAdminRecipe("nope", "admin-1")).toBeNull();
    expect(await getAdminWorkoutPlan("nope")).toBeNull();
    expect(await deactivateAdminWorkoutPlan("nope", "admin-1")).toBeNull();
  });
});
