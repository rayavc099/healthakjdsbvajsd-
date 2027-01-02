/**
 * Admin content management service (P6-T04, spec 13).
 *
 * Recipes: full CRUD with ingredients/steps/substitutes, automatic
 * nutrition calculation per serving from the mapped reference foods
 * (energy/protein/carbs/fat per 100 g × grams), publish/verify/archive.
 *
 * Exercises: CRUD with media (image/animation/video, always with the
 * mandatory license record — spec 8.3), publish/verify/archive.
 *
 * Workout plans: template CRUD with planned exercises per weekday.
 * Every mutation is audited; health data is never touched here.
 */

import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, like, ne, or, sql } from "drizzle-orm";
import { getDb } from "@/data/db";
import {
  exerciseMedia,
  exercises,
  foodItems,
  foodNutrients,
  recipeIngredients,
  recipeSteps,
  recipeSubstitutes,
  recipes,
  workoutPlanExercises,
  workoutPlans,
} from "@/data/schema";
import { writeAudit } from "@/server/admin-audit";
import { AdminInputError } from "@/server/admin-users-service";

export const RECIPE_STATUSES = ["draft", "published", "archived"] as const;
export const EXERCISE_STATUSES = ["draft", "published", "archived"] as const;
export const EXERCISE_CATEGORIES = [
  "strength", "cardio", "yoga", "flexibility", "pilates", "functional", "bodyweight",
] as const;
export const EXERCISE_DIFFICULTIES = ["beginner", "intermediate", "advanced"] as const;
export const WEEK_DAY_CODES = ["sat", "sun", "mon", "tue", "wed", "thu", "fri"] as const;
export const MEDIA_TYPES = ["image", "animation", "video"] as const;

export interface RecipeIngredientInput {
  foodItemId?: string | null;
  ingredientNameFa: string;
  amountGrams?: number | null;
  quantity?: number | null;
  unit?: string | null;
  notes?: string | null;
  sortOrder?: number;
}

export interface RecipeStepInput {
  stepOrder: number;
  titleFa?: string | null;
  bodyFa: string;
  imageUrl?: string | null;
  durationMinutes?: number | null;
}

export interface RecipeSubstituteInput {
  ingredientNameFa: string;
  foodItemId?: string | null;
  nameFa: string;
  amountGrams?: number | null;
  noteFa?: string | null;
  sortOrder?: number;
}

export interface AdminRecipeInput {
  titleFa?: string;
  titleEn?: string | null;
  descriptionFa?: string | null;
  imageUrl?: string | null;
  prepMinutes?: number | null;
  cookMinutes?: number | null;
  difficulty?: string | null;
  servings?: number;
  dietTags?: string[];
  allergens?: string[];
  costEstimateToman?: number | null;
  status?: string;
  sourceKind?: string;
  ingredients?: RecipeIngredientInput[];
  steps?: RecipeStepInput[];
  substitutes?: RecipeSubstituteInput[];
}

export interface ExerciseMediaInput {
  mediaType: string;
  url: string;
  thumbnailUrl?: string | null;
  mimeType?: string | null;
  durationSeconds?: number | null;
  licenseNote: string;
  licenseSource?: string | null;
  sortOrder?: number;
}

export interface AdminExerciseInput {
  nameFa?: string;
  nameEn?: string | null;
  descriptionFa?: string | null;
  category?: string;
  primaryMuscle?: string;
  assistingMuscles?: string[];
  difficulty?: string;
  equipment?: string[];
  locationType?: string;
  instructionsFa?: string | null;
  breathingFa?: string | null;
  commonMistakesFa?: string | null;
  precautionsFa?: string | null;
  status?: string;
  media?: ExerciseMediaInput[];
}

export interface WorkoutPlanExerciseInput {
  exerciseId: string;
  weekDayCode: string;
  sessionLabelFa?: string | null;
  targetSets?: number | null;
  targetReps?: number | null;
  targetWeightKg?: number | null;
  sortOrder?: number;
}

export interface AdminWorkoutPlanInput {
  titleFa?: string;
  goalType?: string | null;
  level?: string | null;
  isActive?: boolean;
  exercises?: WorkoutPlanExerciseInput[];
}

export interface ComputedNutrition {
  kcalPerServing: number;
  proteinGPerServing: number;
  carbsGPerServing: number;
  fatGPerServing: number;
  computedFromMappedFoods: boolean;
}

/** Compute a recipe's nutrition per serving from mapped reference foods. */
export function computeRecipeNutrition(
  ingredients: Array<{ foodItemId: string | null; amountGrams: number | null }>,
  per100g: Record<string, Record<string, number>>,
  servings: number,
): ComputedNutrition {
  let kcal = 0, protein = 0, carbs = 0, fat = 0, mapped = 0;
  for (const ing of ingredients) {
    if (!ing.foodItemId || ing.amountGrams == null) continue;
    const n = per100g[ing.foodItemId];
    if (!n) continue;
    mapped += 1;
    const factor = ing.amountGrams / 100;
    kcal += (n.energy_kcal ?? 0) * factor;
    protein += (n.protein_g ?? 0) * factor;
    carbs += (n.carbs_g ?? 0) * factor;
    fat += (n.fat_g ?? 0) * factor;
  }
  const round = (v: number) => Math.round(v * 10) / 10;
  return {
    kcalPerServing: servings > 0 ? round(kcal / servings) : round(kcal),
    proteinGPerServing: servings > 0 ? round(protein / servings) : round(protein),
    carbsGPerServing: servings > 0 ? round(carbs / servings) : round(carbs),
    fatGPerServing: servings > 0 ? round(fat / servings) : round(fat),
    computedFromMappedFoods: mapped > 0,
  };
}

async function loadFoodNutrients(db: ReturnType<typeof getDb>, foodIds: string[]) {
  const out: Record<string, Record<string, number>> = {};
  if (foodIds.length === 0) return out;
  const rows = await db
    .select({ foodItemId: foodNutrients.foodItemId, nutrientKey: foodNutrients.nutrientKey, amount: foodNutrients.amountPer100g })
    .from(foodNutrients)
    .innerJoin(foodItems, eq(foodItems.id, foodNutrients.foodItemId))
    .where(inArray(foodNutrients.foodItemId, foodIds));
  for (const r of rows) {
    out[r.foodItemId] ??= {};
    out[r.foodItemId][r.nutrientKey] = r.amount;
  }
  return out;
}

/* ---------------------------------------------------------------- recipes */

export async function listAdminRecipes(opts: {
  search?: string | null;
  status?: string | null;
  includeArchived?: boolean;
  limit?: number;
  offset?: number;
}) {
  const db = getDb();
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const offset = Math.max(opts.offset ?? 0, 0);

  const conds = [];
  if (opts.search) {
    const pattern = `%${opts.search.trim()}%`;
    conds.push(or(like(recipes.titleFa, pattern), like(recipes.titleEn, pattern))!);
  }
  if (opts.status && (RECIPE_STATUSES as readonly string[]).includes(opts.status)) {
    conds.push(eq(recipes.status, opts.status));
  }
  if (!opts.includeArchived) {
    conds.push(ne(recipes.status, "archived"));
  }
  const where = and(...conds);

  const rows = await db
    .select({
      id: recipes.id,
      titleFa: recipes.titleFa,
      titleEn: recipes.titleEn,
      imageUrl: recipes.imageUrl,
      servings: recipes.servings,
      status: recipes.status,
      sourceKind: recipes.sourceKind,
      verifiedBy: recipes.verifiedBy,
      ingredientCount: sql<number>`(SELECT count(*) FROM ${recipeIngredients} WHERE ${recipeIngredients.recipeId} = ${recipes.id})`,
      stepCount: sql<number>`(SELECT count(*) FROM ${recipeSteps} WHERE ${recipeSteps.recipeId} = ${recipes.id})`,
      createdAt: recipes.createdAt,
      updatedAt: recipes.updatedAt,
    })
    .from(recipes)
    .where(where)
    .orderBy(desc(recipes.updatedAt))
    .limit(limit)
    .offset(offset);

  const [countRow] = await db.select({ count: sql<number>`count(*)` }).from(recipes).where(where);
  return {
    recipes: rows.map((r) => ({
      ...r,
      createdAt: new Date(r.createdAt).toISOString(),
      updatedAt: new Date(r.updatedAt).toISOString(),
    })),
    total: countRow.count,
  };
}

function validateRecipeInput(input: AdminRecipeInput, requireTitle = true) {
  const titleFa = input.titleFa?.trim();
  if (requireTitle && !titleFa) throw new AdminInputError("VALIDATION_ERROR", "عنوان رسپی الزامی است.");
  if (titleFa && titleFa.length > 140) throw new AdminInputError("VALIDATION_ERROR", "عنوان رسپی حداکثر ۱۴۰ نویسه است.");
  if (input.status !== undefined && !(RECIPE_STATUSES as readonly string[]).includes(input.status)) {
    throw new AdminInputError("INVALID_STATUS", "وضعیت رسپی نامعتبر است.");
  }
  if (input.difficulty !== undefined && input.difficulty !== null && !["easy", "medium", "hard"].includes(input.difficulty)) {
    throw new AdminInputError("INVALID_DIFFICULTY", "سطح سختی نامعتبر است.");
  }
  if (input.servings !== undefined && (!Number.isInteger(input.servings) || input.servings < 1)) {
    throw new AdminInputError("INVALID_SERVINGS", "تعداد رك باید عدد مثبت تمام باشد.");
  }
}

async function loadRecipeChildren(db: ReturnType<typeof getDb>, recipeId: string) {
  const [ingredients, steps, substitutes] = await Promise.all([
    db.select().from(recipeIngredients).where(eq(recipeIngredients.recipeId, recipeId)).orderBy(recipeIngredients.sortOrder),
    db.select().from(recipeSteps).where(eq(recipeSteps.recipeId, recipeId)).orderBy(recipeSteps.stepOrder),
    db.select().from(recipeSubstitutes).where(eq(recipeSubstitutes.recipeId, recipeId)).orderBy(recipeSubstitutes.sortOrder),
  ]);
  return { ingredients, steps, substitutes };
}

export async function getAdminRecipe(recipeId: string) {
  const db = getDb();
  const [recipe] = await db.select().from(recipes).where(eq(recipes.id, recipeId)).limit(1);
  if (!recipe) return null;
  const children = await loadRecipeChildren(db, recipeId);
  const foodIds = children.ingredients.map((i) => i.foodItemId).filter((v): v is string => !!v);
  const per100g = await loadFoodNutrients(db, foodIds);
  const nutrition = computeRecipeNutrition(
    children.ingredients.map((i) => ({ foodItemId: i.foodItemId, amountGrams: i.amountGrams })),
    per100g,
    recipe.servings,
  );
  return {
    ...recipe,
    isActive: recipe.status !== "archived",
    dietTags: parseJsonArray(recipe.dietTagsJson),
    allergens: parseJsonArray(recipe.allergensJson),
    ingredients: children.ingredients.map((i) => ({
      foodItemId: i.foodItemId,
      ingredientNameFa: i.ingredientNameFa,
      amountGrams: i.amountGrams,
      quantity: i.quantity,
      unit: i.unit,
      notes: i.notes,
      sortOrder: i.sortOrder,
    })),
    steps: children.steps.map((s) => ({
      stepOrder: s.stepOrder,
      titleFa: s.titleFa,
      bodyFa: s.bodyFa,
      imageUrl: s.imageUrl,
      durationMinutes: s.durationMinutes,
    })),
    substitutes: children.substitutes.map((s) => ({
      ingredientNameFa: s.ingredientNameFa,
      foodItemId: s.foodItemId,
      nameFa: s.nameFa,
      amountGrams: s.amountGrams,
      noteFa: s.noteFa,
      sortOrder: s.sortOrder,
    })),
    nutrition,
    createdAt: new Date(recipe.createdAt).toISOString(),
    updatedAt: new Date(recipe.updatedAt).toISOString(),
  };
}

function parseJsonArray(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? (v as string[]) : [];
  } catch {
    return [];
  }
}

async function assertFoodItemsExist(db: ReturnType<typeof getDb>, foodIds: string[]) {
  if (foodIds.length === 0) return;
  const rows = await db.select({ id: foodItems.id }).from(foodItems).where(inArray(foodItems.id, foodIds));
  const found = new Set(rows.map((r) => r.id));
  const missing = foodIds.filter((f) => !found.has(f));
  if (missing.length > 0) {
    throw new AdminInputError("FOOD_NOT_FOUND", `غذا(های) مرجع یافت نشد: ${missing.join("، ")}`);
  }
}

async function validateRecipeIngredientFoods(db: ReturnType<typeof getDb>, ingredients: RecipeIngredientInput[] | undefined, substitutes: RecipeSubstituteInput[] | undefined) {
  const ids = [
    ...(ingredients ?? []).map((i) => i.foodItemId),
    ...(substitutes ?? []).map((s) => s.foodItemId),
  ].filter((v): v is string => !!v);
  await assertFoodItemsExist(db, ids);
}

/** Create a recipe; nutrition is computed automatically from mapped foods. */
export async function createAdminRecipe(input: AdminRecipeInput, actorUserId: string) {
  const db = getDb();
  validateRecipeInput(input);
  await validateRecipeIngredientFoods(db, input.ingredients, input.substitutes);

  const status = input.status ?? "draft";
  const [recipe] = await db
    .insert(recipes)
    .values({
      id: randomUUID(),
      titleFa: input.titleFa!.trim(),
      titleEn: input.titleEn?.trim() || null,
      descriptionFa: input.descriptionFa?.trim() || null,
      imageUrl: input.imageUrl?.trim() || null,
      prepMinutes: input.prepMinutes ?? null,
      cookMinutes: input.cookMinutes ?? null,
      difficulty: input.difficulty ?? null,
      servings: input.servings ?? 1,
      dietTagsJson: input.dietTags && input.dietTags.length > 0 ? JSON.stringify(input.dietTags) : null,
      allergensJson: input.allergens && input.allergens.length > 0 ? JSON.stringify(input.allergens) : null,
      costEstimateToman: input.costEstimateToman ?? null,
      status,
      sourceKind: input.sourceKind ?? "editorial",
      createdByUserId: actorUserId,
    })
    .returning();

  await saveRecipeChildren(db, recipe.id, input);

  await writeAudit({
    actorUserId,
    action: "recipe.create",
    entityType: "recipe",
    entityId: recipe.id,
    afterJson: { titleFa: recipe.titleFa, status, servings: recipe.servings },
  });

  return { ok: true, recipe: await getAdminRecipe(recipe.id) };
}

async function saveRecipeChildren(
  db: ReturnType<typeof getDb>,
  recipeId: string,
  input: Pick<AdminRecipeInput, "ingredients" | "steps" | "substitutes">,
) {
  if (input.ingredients) {
    await db.delete(recipeIngredients).where(eq(recipeIngredients.recipeId, recipeId));
    await db.insert(recipeIngredients).values(
      input.ingredients.map((i, idx) => ({
        id: randomUUID(),
        recipeId,
        foodItemId: i.foodItemId ?? null,
        ingredientNameFa: i.ingredientNameFa.trim(),
        amountGrams: i.amountGrams ?? null,
        quantity: i.quantity ?? null,
        unit: i.unit ?? null,
        notes: i.notes ?? null,
        sortOrder: i.sortOrder ?? idx,
      })),
    );
  }
  if (input.steps) {
    await db.delete(recipeSteps).where(eq(recipeSteps.recipeId, recipeId));
    await db.insert(recipeSteps).values(
      input.steps.map((s) => ({
        id: randomUUID(),
        recipeId,
        stepOrder: s.stepOrder,
        titleFa: s.titleFa ?? null,
        bodyFa: s.bodyFa.trim(),
        imageUrl: s.imageUrl ?? null,
        durationMinutes: s.durationMinutes ?? null,
      })),
    );
  }
  if (input.substitutes) {
    await db.delete(recipeSubstitutes).where(eq(recipeSubstitutes.recipeId, recipeId));
    await db.insert(recipeSubstitutes).values(
      input.substitutes.map((s, idx) => ({
        id: randomUUID(),
        recipeId,
        ingredientNameFa: s.ingredientNameFa.trim(),
        foodItemId: s.foodItemId ?? null,
        nameFa: s.nameFa.trim(),
        amountGrams: s.amountGrams ?? null,
        noteFa: s.noteFa ?? null,
        sortOrder: s.sortOrder ?? idx,
      })),
    );
  }
}

export async function updateAdminRecipe(recipeId: string, input: AdminRecipeInput, actorUserId: string) {
  const db = getDb();
  const [recipe] = await db.select().from(recipes).where(eq(recipes.id, recipeId)).limit(1);
  if (!recipe) return null;
  validateRecipeInput(input, false);
  if (input.ingredients || input.substitutes) {
    await validateRecipeIngredientFoods(db, input.ingredients, input.substitutes);
  }

  const patch: Record<string, unknown> = { updatedAt: new Date() };
  const before: Record<string, unknown> = {};
  if (input.titleFa !== undefined) {
    const titleFa = input.titleFa.trim();
    if (!titleFa) throw new AdminInputError("VALIDATION_ERROR", "عنوان رسپی الزامی است.");
    before.titleFa = recipe.titleFa;
    patch.titleFa = titleFa;
  }
  if (input.titleEn !== undefined) {
    before.titleEn = recipe.titleEn;
    patch.titleEn = input.titleEn?.trim() || null;
  }
  if (input.descriptionFa !== undefined) {
    before.descriptionFa = recipe.descriptionFa;
    patch.descriptionFa = input.descriptionFa?.trim() || null;
  }
  if (input.imageUrl !== undefined) {
    before.imageUrl = recipe.imageUrl;
    patch.imageUrl = input.imageUrl?.trim() || null;
  }
  if (input.prepMinutes !== undefined) {
    before.prepMinutes = recipe.prepMinutes;
    patch.prepMinutes = input.prepMinutes ?? null;
  }
  if (input.cookMinutes !== undefined) {
    before.cookMinutes = recipe.cookMinutes;
    patch.cookMinutes = input.cookMinutes ?? null;
  }
  if (input.difficulty !== undefined) {
    before.difficulty = recipe.difficulty;
    patch.difficulty = input.difficulty ?? null;
  }
  if (input.servings !== undefined) {
    before.servings = recipe.servings;
    patch.servings = input.servings;
  }
  if (input.dietTags !== undefined) {
    before.dietTagsJson = recipe.dietTagsJson;
    patch.dietTagsJson = input.dietTags.length > 0 ? JSON.stringify(input.dietTags) : null;
  }
  if (input.allergens !== undefined) {
    before.allergensJson = recipe.allergensJson;
    patch.allergensJson = input.allergens.length > 0 ? JSON.stringify(input.allergens) : null;
  }
  if (input.costEstimateToman !== undefined) {
    before.costEstimateToman = recipe.costEstimateToman;
    patch.costEstimateToman = input.costEstimateToman ?? null;
  }
  if (input.status !== undefined) {
    before.status = recipe.status;
    patch.status = input.status;
  }
  if (input.sourceKind !== undefined) {
    before.sourceKind = recipe.sourceKind;
    patch.sourceKind = input.sourceKind;
  }

  await db.update(recipes).set(patch).where(eq(recipes.id, recipeId));
  await saveRecipeChildren(db, recipeId, input);

  await writeAudit({
    actorUserId,
    action: "recipe.update",
    entityType: "recipe",
    entityId: recipeId,
    beforeJson: before,
    afterJson: patch,
  });

  return { ok: true, recipe: await getAdminRecipe(recipeId) };
}

/** Publish or archive a recipe; publish requires verification first. */
export async function setAdminRecipeStatus(recipeId: string, status: string, actorUserId: string) {
  const db = getDb();
  if (!(RECIPE_STATUSES as readonly string[]).includes(status)) {
    throw new AdminInputError("INVALID_STATUS", "وضعیت رسپی نامعتبر است.");
  }
  const [recipe] = await db
    .select({ id: recipes.id, status: recipes.status, verifiedBy: recipes.verifiedBy, titleFa: recipes.titleFa })
    .from(recipes)
    .where(eq(recipes.id, recipeId))
    .limit(1);
  if (!recipe) return null;
  if (status === "published" && !recipe.verifiedBy) {
    throw new AdminInputError("NOT_VERIFIED", "برای انتشار رسپی، ابتدا توسط متخصص تأیید کنید.");
  }

  await db.update(recipes).set({ status, updatedAt: new Date() }).where(eq(recipes.id, recipeId));
  await writeAudit({
    actorUserId,
    action: status === "published" ? "recipe.publish" : status === "archived" ? "recipe.archive" : "recipe.update",
    entityType: "recipe",
    entityId: recipeId,
    beforeJson: { status: recipe.status },
    afterJson: { status },
  });

  return { ok: true, status, titleFa: recipe.titleFa };
}

/** Verify (expert/editor) a recipe: the publish gate. */
export async function verifyAdminRecipe(recipeId: string, actorUserId: string) {
  const db = getDb();
  const [recipe] = await db
    .select({ id: recipes.id, titleFa: recipes.titleFa })
    .from(recipes)
    .where(eq(recipes.id, recipeId))
    .limit(1);
  if (!recipe) return null;

  await db
    .update(recipes)
    .set({ verifiedBy: actorUserId, updatedAt: new Date() })
    .where(eq(recipes.id, recipeId));

  await writeAudit({
    actorUserId,
    action: "recipe.verify",
    entityType: "recipe",
    entityId: recipeId,
    afterJson: { verifiedBy: actorUserId, titleFa: recipe.titleFa },
  });

  return { ok: true, verifiedBy: actorUserId };
}

/* -------------------------------------------------------------- exercises */

export async function listAdminExercises(opts: {
  search?: string | null;
  category?: string | null;
  difficulty?: string | null;
  status?: string | null;
  includeArchived?: boolean;
  limit?: number;
  offset?: number;
}) {
  const db = getDb();
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const offset = Math.max(opts.offset ?? 0, 0);

  const conds = [];
  if (opts.search) {
    const pattern = `%${opts.search.trim()}%`;
    conds.push(or(like(exercises.nameFa, pattern), like(exercises.nameEn, pattern))!);
  }
  if (opts.category && (EXERCISE_CATEGORIES as readonly string[]).includes(opts.category)) {
    conds.push(eq(exercises.category, opts.category));
  }
  if (opts.difficulty && (EXERCISE_DIFFICULTIES as readonly string[]).includes(opts.difficulty)) {
    conds.push(eq(exercises.difficulty, opts.difficulty));
  }
  if (opts.status && (EXERCISE_STATUSES as readonly string[]).includes(opts.status)) {
    conds.push(eq(exercises.status, opts.status));
  }
  if (!opts.includeArchived) {
    conds.push(ne(exercises.status, "archived"));
  }
  const where = and(...conds);

  const rows = await db
    .select({
      id: exercises.id,
      nameFa: exercises.nameFa,
      nameEn: exercises.nameEn,
      category: exercises.category,
      primaryMuscle: exercises.primaryMuscle,
      difficulty: exercises.difficulty,
      status: exercises.status,
      verifiedBy: exercises.verifiedBy,
      mediaCount: sql<number>`(SELECT count(*) FROM ${exerciseMedia} WHERE ${exerciseMedia.exerciseId} = ${exercises.id})`,
      createdAt: exercises.createdAt,
      updatedAt: exercises.updatedAt,
    })
    .from(exercises)
    .where(where)
    .orderBy(desc(exercises.updatedAt))
    .limit(limit)
    .offset(offset);

  const [countRow] = await db.select({ count: sql<number>`count(*)` }).from(exercises).where(where);
  return {
    exercises: rows.map((r) => ({
      ...r,
      createdAt: new Date(r.createdAt).toISOString(),
      updatedAt: new Date(r.updatedAt).toISOString(),
    })),
    total: countRow.count,
  };
}

function validateExerciseInput(input: AdminExerciseInput, requireName = true) {
  const nameFa = input.nameFa?.trim();
  if (requireName && !nameFa) throw new AdminInputError("VALIDATION_ERROR", "نام حرکت الزامی است.");
  if (nameFa && nameFa.length > 120) throw new AdminInputError("VALIDATION_ERROR", "نام حرکت حداکثر ۱۲۰ نویسه است.");
  if (input.status !== undefined && !(EXERCISE_STATUSES as readonly string[]).includes(input.status)) {
    throw new AdminInputError("INVALID_STATUS", "وضعیت حرکت نامعتبر است.");
  }
  if (input.category !== undefined && !(EXERCISE_CATEGORIES as readonly string[]).includes(input.category)) {
    throw new AdminInputError("INVALID_CATEGORY", "دسته‌بندی حرکت نامعتبر است.");
  }
  if (input.difficulty !== undefined && !(EXERCISE_DIFFICULTIES as readonly string[]).includes(input.difficulty)) {
    throw new AdminInputError("INVALID_DIFFICULTY", "سطح حرکت نامعتبر است.");
  }
}

export async function getAdminExercise(exerciseId: string) {
  const db = getDb();
  const [exercise] = await db.select().from(exercises).where(eq(exercises.id, exerciseId)).limit(1);
  if (!exercise) return null;
  const media = await db
    .select({
      mediaType: exerciseMedia.mediaType,
      url: exerciseMedia.url,
      thumbnailUrl: exerciseMedia.thumbnailUrl,
      mimeType: exerciseMedia.mimeType,
      durationSeconds: exerciseMedia.durationSeconds,
      licenseNote: exerciseMedia.licenseNote,
      licenseSource: exerciseMedia.licenseSource,
      sortOrder: exerciseMedia.sortOrder,
    })
    .from(exerciseMedia)
    .where(eq(exerciseMedia.exerciseId, exerciseId))
    .orderBy(exerciseMedia.sortOrder);
  return {
    ...exercise,
    isActive: exercise.status !== "archived",
    assistingMuscles: parseJsonArray(exercise.assistingMusclesJson),
    equipment: parseJsonArray(exercise.equipmentJson),
    media: media.map((m) => ({
      mediaType: m.mediaType,
      url: m.url,
      thumbnailUrl: m.thumbnailUrl,
      mimeType: m.mimeType,
      durationSeconds: m.durationSeconds,
      licenseNote: m.licenseNote,
      licenseSource: m.licenseSource,
      sortOrder: m.sortOrder,
    })),
    createdAt: new Date(exercise.createdAt).toISOString(),
    updatedAt: new Date(exercise.updatedAt).toISOString(),
  };
}

async function saveExerciseMedia(
  db: ReturnType<typeof getDb>,
  exerciseId: string,
  media: ExerciseMediaInput[] | undefined,
) {
  if (!media) return;
  await db.delete(exerciseMedia).where(eq(exerciseMedia.exerciseId, exerciseId));
  for (const m of media) {
    if (!(MEDIA_TYPES as readonly string[]).includes(m.mediaType)) {
      throw new AdminInputError("INVALID_MEDIA_TYPE", "نوع رسانه نامعتبر است.");
    }
    const licenseNote = m.licenseNote?.trim();
    if (!licenseNote) {
      throw new AdminInputError("LICENSE_REQUIRED", "برای هر رسانه، یادداشت مجوز الزامی است (سند ۸.۳).");
    }
    await db.insert(exerciseMedia).values({
      id: randomUUID(),
      exerciseId,
      mediaType: m.mediaType,
      url: m.url.trim(),
      thumbnailUrl: m.thumbnailUrl ?? null,
      mimeType: m.mimeType ?? null,
      durationSeconds: m.durationSeconds ?? null,
      licenseNote,
      licenseSource: m.licenseSource ?? null,
      sortOrder: m.sortOrder ?? 0,
    });
  }
}

export async function createAdminExercise(input: AdminExerciseInput, actorUserId: string) {
  const db = getDb();
  validateExerciseInput(input);
  const [exercise] = await db
    .insert(exercises)
    .values({
      id: randomUUID(),
      nameFa: input.nameFa!.trim(),
      nameEn: input.nameEn?.trim() || null,
      descriptionFa: input.descriptionFa?.trim() || null,
      category: input.category ?? "strength",
      primaryMuscle: input.primaryMuscle?.trim() || "general",
      assistingMusclesJson: input.assistingMuscles?.length ? JSON.stringify(input.assistingMuscles) : null,
      difficulty: input.difficulty ?? "beginner",
      equipmentJson: input.equipment?.length ? JSON.stringify(input.equipment) : null,
      locationType: input.locationType ?? "both",
      instructionsFa: input.instructionsFa?.trim() || null,
      breathingFa: input.breathingFa?.trim() || null,
      commonMistakesFa: input.commonMistakesFa?.trim() || null,
      precautionsFa: input.precautionsFa?.trim() || null,
      status: input.status ?? "draft",
    })
    .returning();

  await saveExerciseMedia(db, exercise.id, input.media);

  await writeAudit({
    actorUserId,
    action: "exercise.create",
    entityType: "exercise",
    entityId: exercise.id,
    afterJson: { nameFa: exercise.nameFa, category: exercise.category, status: exercise.status },
  });

  return { ok: true, exercise: await getAdminExercise(exercise.id) };
}

export async function updateAdminExercise(exerciseId: string, input: AdminExerciseInput, actorUserId: string) {
  const db = getDb();
  const [exercise] = await db.select().from(exercises).where(eq(exercises.id, exerciseId)).limit(1);
  if (!exercise) return null;
  validateExerciseInput(input, false);

  const patch: Record<string, unknown> = { updatedAt: new Date() };
  const before: Record<string, unknown> = {};
  if (input.nameFa !== undefined) {
    const nameFa = input.nameFa.trim();
    if (!nameFa) throw new AdminInputError("VALIDATION_ERROR", "نام حرکت الزامی است.");
    before.nameFa = exercise.nameFa;
    patch.nameFa = nameFa;
  }
  if (input.nameEn !== undefined) {
    before.nameEn = exercise.nameEn;
    patch.nameEn = input.nameEn?.trim() || null;
  }
  if (input.descriptionFa !== undefined) {
    before.descriptionFa = exercise.descriptionFa;
    patch.descriptionFa = input.descriptionFa?.trim() || null;
  }
  if (input.category !== undefined) {
    before.category = exercise.category;
    patch.category = input.category;
  }
  if (input.primaryMuscle !== undefined) {
    before.primaryMuscle = exercise.primaryMuscle;
    patch.primaryMuscle = input.primaryMuscle.trim() || "general";
  }
  if (input.difficulty !== undefined) {
    before.difficulty = exercise.difficulty;
    patch.difficulty = input.difficulty;
  }
  if (input.locationType !== undefined) {
    before.locationType = exercise.locationType;
    patch.locationType = input.locationType;
  }
  if (input.assistingMuscles !== undefined) {
    before.assistingMusclesJson = exercise.assistingMusclesJson;
    patch.assistingMusclesJson = input.assistingMuscles.length ? JSON.stringify(input.assistingMuscles) : null;
  }
  if (input.equipment !== undefined) {
    before.equipmentJson = exercise.equipmentJson;
    patch.equipmentJson = input.equipment.length ? JSON.stringify(input.equipment) : null;
  }
  if (input.instructionsFa !== undefined) {
    before.instructionsFa = exercise.instructionsFa;
    patch.instructionsFa = input.instructionsFa?.trim() || null;
  }
  if (input.breathingFa !== undefined) {
    before.breathingFa = exercise.breathingFa;
    patch.breathingFa = input.breathingFa?.trim() || null;
  }
  if (input.commonMistakesFa !== undefined) {
    before.commonMistakesFa = exercise.commonMistakesFa;
    patch.commonMistakesFa = input.commonMistakesFa?.trim() || null;
  }
  if (input.precautionsFa !== undefined) {
    before.precautionsFa = exercise.precautionsFa;
    patch.precautionsFa = input.precautionsFa?.trim() || null;
  }
  if (input.status !== undefined) {
    before.status = exercise.status;
    patch.status = input.status;
  }

  await db.update(exercises).set(patch).where(eq(exercises.id, exerciseId));
  await saveExerciseMedia(db, exerciseId, input.media);

  await writeAudit({
    actorUserId,
    action: "exercise.update",
    entityType: "exercise",
    entityId: exerciseId,
    beforeJson: before,
    afterJson: patch,
  });

  return { ok: true, exercise: await getAdminExercise(exerciseId) };
}

export async function setAdminExerciseStatus(exerciseId: string, status: string, actorUserId: string) {
  const db = getDb();
  if (!(EXERCISE_STATUSES as readonly string[]).includes(status)) {
    throw new AdminInputError("INVALID_STATUS", "وضعیت حرکت نامعتبر است.");
  }
  const [exercise] = await db
    .select({ id: exercises.id, status: exercises.status, verifiedBy: exercises.verifiedBy, nameFa: exercises.nameFa })
    .from(exercises)
    .where(eq(exercises.id, exerciseId))
    .limit(1);
  if (!exercise) return null;
  if (status === "published" && !exercise.verifiedBy) {
    throw new AdminInputError("NOT_VERIFIED", "برای انتشار حرکت، ابتدا توسط مربی/متخصص تأیید کنید.");
  }

  await db.update(exercises).set({ status, updatedAt: new Date() }).where(eq(exercises.id, exerciseId));
  await writeAudit({
    actorUserId,
    action: status === "published" ? "exercise.publish" : status === "archived" ? "exercise.archive" : "exercise.update",
    entityType: "exercise",
    entityId: exerciseId,
    beforeJson: { status: exercise.status },
    afterJson: { status },
  });

  return { ok: true, status, nameFa: exercise.nameFa };
}

export async function verifyAdminExercise(exerciseId: string, actorUserId: string) {
  const db = getDb();
  const [exercise] = await db
    .select({ id: exercises.id, nameFa: exercises.nameFa })
    .from(exercises)
    .where(eq(exercises.id, exerciseId))
    .limit(1);
  if (!exercise) return null;

  await db
    .update(exercises)
    .set({ verifiedBy: actorUserId, updatedAt: new Date() })
    .where(eq(exercises.id, exerciseId));

  await writeAudit({
    actorUserId,
    action: "exercise.verify",
    entityType: "exercise",
    entityId: exerciseId,
    afterJson: { verifiedBy: actorUserId, nameFa: exercise.nameFa },
  });

  return { ok: true, verifiedBy: actorUserId };
}

/* ----------------------------------------------------------- workout plans */

export async function listAdminWorkoutPlans(opts: { includeInactive?: boolean; limit?: number; offset?: number } = {}) {
  const db = getDb();
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const offset = Math.max(opts.offset ?? 0, 0);
  const conds = [eq(workoutPlans.isTemplate, true)];
  if (!opts.includeInactive) conds.push(eq(workoutPlans.isActive, true));
  const where = and(...conds);

  const rows = await db
    .select({
      id: workoutPlans.id,
      titleFa: workoutPlans.titleFa,
      goalType: workoutPlans.goalType,
      level: workoutPlans.level,
      isActive: workoutPlans.isActive,
      exerciseCount: sql<number>`(SELECT count(*) FROM ${workoutPlanExercises} WHERE ${workoutPlanExercises.workoutPlanId} = ${workoutPlans.id})`,
      createdAt: workoutPlans.createdAt,
      updatedAt: workoutPlans.updatedAt,
    })
    .from(workoutPlans)
    .where(where)
    .orderBy(desc(workoutPlans.updatedAt))
    .limit(limit)
    .offset(offset);
  const [countRow] = await db.select({ count: sql<number>`count(*)` }).from(workoutPlans).where(where);
  return {
    plans: rows.map((r) => ({
      ...r,
      isActive: Boolean(r.isActive),
      createdAt: new Date(r.createdAt).toISOString(),
      updatedAt: new Date(r.updatedAt).toISOString(),
    })),
    total: countRow.count,
  };
}

export async function getAdminWorkoutPlan(planId: string) {
  const db = getDb();
  const [plan] = await db.select().from(workoutPlans).where(eq(workoutPlans.id, planId)).limit(1);
  if (!plan) return null;
  const rows = await db
    .select({
      exerciseId: workoutPlanExercises.exerciseId,
      weekDayCode: workoutPlanExercises.weekDayCode,
      sessionLabelFa: workoutPlanExercises.sessionLabelFa,
      targetSets: workoutPlanExercises.targetSets,
      targetReps: workoutPlanExercises.targetReps,
      targetWeightKg: workoutPlanExercises.targetWeightKg,
      sortOrder: workoutPlanExercises.sortOrder,
    })
    .from(workoutPlanExercises)
    .where(eq(workoutPlanExercises.workoutPlanId, planId))
    .orderBy(workoutPlanExercises.weekDayCode, workoutPlanExercises.sortOrder);
  return {
    ...plan,
    isActive: Boolean(plan.isActive),
    isTemplate: Boolean(plan.isTemplate),
    exercises: rows,
    createdAt: new Date(plan.createdAt).toISOString(),
    updatedAt: new Date(plan.updatedAt).toISOString(),
  };
}

async function validatePlanExercises(input: AdminWorkoutPlanInput, db: ReturnType<typeof getDb>) {
  for (const e of input.exercises ?? []) {
    if (!(WEEK_DAY_CODES as readonly string[]).includes(e.weekDayCode)) {
      throw new AdminInputError("INVALID_DAY", "روز هفته نامعتبر است.");
    }
  }
  const ids = [...new Set((input.exercises ?? []).map((e) => e.exerciseId))];
  if (ids.length > 0) await assertExercisesExist(db, ids);
}

async function assertExercisesExist(db: ReturnType<typeof getDb>, ids: string[]) {
  const rows = await db.select({ id: exercises.id }).from(exercises).where(inArray(exercises.id, ids));
  const found = new Set(rows.map((r) => r.id));
  const missing = ids.filter((id) => !found.has(id));
  if (missing.length > 0) {
    throw new AdminInputError("EXERCISE_NOT_FOUND", `حرکت(ها) یافت نشد: ${missing.join("، ")}`);
  }
}

async function savePlanExercises(db: ReturnType<typeof getDb>, planId: string, exercises: WorkoutPlanExerciseInput[] | undefined) {
  if (!exercises) return;
  await db.delete(workoutPlanExercises).where(eq(workoutPlanExercises.workoutPlanId, planId));
  await db.insert(workoutPlanExercises).values(
    exercises.map((e, idx) => ({
      id: randomUUID(),
      workoutPlanId: planId,
      exerciseId: e.exerciseId,
      weekDayCode: e.weekDayCode,
      sessionLabelFa: e.sessionLabelFa ?? null,
      targetSets: e.targetSets ?? null,
      targetReps: e.targetReps ?? null,
      targetWeightKg: e.targetWeightKg ?? null,
      sortOrder: e.sortOrder ?? idx,
    })),
  );
}

export async function createAdminWorkoutPlan(input: AdminWorkoutPlanInput, actorUserId: string) {
  const db = getDb();
  const titleFa = input.titleFa?.trim();
  if (!titleFa) throw new AdminInputError("VALIDATION_ERROR", "عنوان برنامه الزامی است.");
  await validatePlanExercises(input, db);

  const [plan] = await db
    .insert(workoutPlans)
    .values({
      id: randomUUID(),
      userId: null, // admin templates are shared
      titleFa,
      goalType: input.goalType ?? null,
      level: input.level ?? null,
      isTemplate: true,
      isActive: input.isActive ?? true,
    })
    .returning();

  await savePlanExercises(db, plan.id, input.exercises);

  await writeAudit({
    actorUserId,
    action: "workout_plan.create",
    entityType: "workout_plan",
    entityId: plan.id,
    afterJson: { titleFa, goalType: plan.goalType, level: plan.level },
  });

  return { ok: true, plan: await getAdminWorkoutPlan(plan.id) };
}

export async function updateAdminWorkoutPlan(planId: string, input: AdminWorkoutPlanInput, actorUserId: string) {
  const db = getDb();
  const [plan] = await db.select().from(workoutPlans).where(eq(workoutPlans.id, planId)).limit(1);
  if (!plan) return null;
  if (input.titleFa !== undefined) {
    const titleFa = input.titleFa.trim();
    if (!titleFa) throw new AdminInputError("VALIDATION_ERROR", "عنوان برنامه الزامی است.");
  }
  await validatePlanExercises(input, db);

  const patch: Record<string, unknown> = { updatedAt: new Date() };
  const before: Record<string, unknown> = {};
  if (input.titleFa !== undefined) {
    before.titleFa = plan.titleFa;
    patch.titleFa = input.titleFa.trim();
  }
  if (input.goalType !== undefined) {
    before.goalType = plan.goalType;
    patch.goalType = input.goalType ?? null;
  }
  if (input.level !== undefined) {
    before.level = plan.level;
    patch.level = input.level ?? null;
  }
  if (input.isActive !== undefined) {
    before.isActive = plan.isActive;
    patch.isActive = input.isActive;
  }

  await db.update(workoutPlans).set(patch).where(eq(workoutPlans.id, planId));
  await savePlanExercises(db, planId, input.exercises);

  await writeAudit({
    actorUserId,
    action: "workout_plan.update",
    entityType: "workout_plan",
    entityId: planId,
    beforeJson: before,
    afterJson: patch,
  });

  return { ok: true, plan: await getAdminWorkoutPlan(planId) };
}

export async function deactivateAdminWorkoutPlan(planId: string, actorUserId: string) {
  const db = getDb();
  const [plan] = await db
    .select({ id: workoutPlans.id, isActive: workoutPlans.isActive })
    .from(workoutPlans)
    .where(eq(workoutPlans.id, planId))
    .limit(1);
  if (!plan) return null;

  await db.update(workoutPlans).set({ isActive: false, updatedAt: new Date() }).where(eq(workoutPlans.id, planId));
  await writeAudit({
    actorUserId,
    action: "workout_plan.deactivate",
    entityType: "workout_plan",
    entityId: planId,
    beforeJson: { isActive: Boolean(plan.isActive) },
    afterJson: { isActive: false },
  });
  return { ok: true, isActive: false };
}
