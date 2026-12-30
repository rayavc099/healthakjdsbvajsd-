/**
 * Meal logging service (P1-T05).
 *
 * Rules that must not be broken:
 * - Numbers come from the reference DB and the health engine ONLY. The client
 *   never sends kcal/macros; the server recomputes them from food_nutrients
 *   (per 100 g) and stores a SNAPSHOT in meal_log_items so later edits to a
 *   food never rewrite history (spec 14.5).
 * - Unit → grams conversion uses the food's OWN portion table (spec 5.4);
 *   an undefined unit is rejected, never guessed.
 * - Reference foods and the user's own foods stay separate (owner_user_id).
 */
import { and, asc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { getDb } from "@/data/db";
import {
  foodAliases,
  foodItems,
  foodNutrients,
  foodPortions,
  foodSources,
  mealLogItems,
  mealLogs,
} from "@/data/schema";
import { faSearchKey, normalizeFaText } from "@/lib/fa";
import { scaleNutrients, toGrams, type PortionGrams, type PortionUnit } from "@/lib/health-engine";
import {
  dayBoundsUtc,
  validateMealInput,
  type MealInput,
  type MealType,
  type ValidatedMeal,
  type ValidatedMealItem,
} from "@/lib/meal";

const SOURCE_USER = "src_user";

export interface MealItemView {
  id: string;
  foodItemId: string | null;
  nameFa: string;
  nameEn: string | null;
  quantity: number;
  unit: string;
  amountGrams: number;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
}

export interface MealView {
  id: string;
  mealType: MealType;
  loggedAt: string;
  source: string;
  notes: string | null;
  items: MealItemView[];
  totals: { kcal: number; proteinG: number; carbsG: number; fatG: number; fiberG: number };
}

export type MealResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; messageFa: string; details?: unknown };

/** Per-food unit table → the shape the health engine expects. */
function toPortionGrams(rows: Array<{ unit: string; gramsPerUnit: number | null }>): PortionGrams {
  const map: PortionGrams = {};
  for (const row of rows) {
    if (row.gramsPerUnit && row.gramsPerUnit > 0) {
      map[row.unit as Exclude<PortionUnit, "g" | "kg">] = row.gramsPerUnit;
    }
  }
  return map;
}

interface FoodForMeal {
  id: string;
  nameFa: string;
  nameEn: string | null;
  ownerUserId: string | null;
  portions: Array<{ unit: string; gramsPerUnit: number | null }>;
  nutrients: Map<string, number>;
}

/**
 * Resolve one food for meal logging: reference foods are visible to everyone,
 * user foods only to their owner.
 */
async function loadFoodForMeal(foodId: string, userId: string): Promise<FoodForMeal | null> {
  const db = getDb();
  const [item] = await db.select().from(foodItems).where(eq(foodItems.id, foodId)).limit(1);
  if (!item || !item.isActive) return null;
  if (item.ownerUserId != null && item.ownerUserId !== userId) return null;

  const [portions, nutrients] = await Promise.all([
    db.select().from(foodPortions).where(eq(foodPortions.foodItemId, foodId)),
    db.select().from(foodNutrients).where(eq(foodNutrients.foodItemId, foodId)),
  ]);

  return {
    id: item.id,
    nameFa: item.nameFa,
    nameEn: item.nameEn,
    ownerUserId: item.ownerUserId,
    portions: portions.map((p) => ({ unit: p.unit, gramsPerUnit: p.gramsPerUnit })),
    nutrients: new Map(nutrients.map((n) => [n.nutrientKey, n.amountPer100g])),
  };
}

/** Grams for one item, using the food's own unit table (spec 5.4). */
function resolveGrams(food: FoodForMeal, item: ValidatedMealItem): { grams: number; unit: string } {
  if (item.unit === "g") return { grams: item.quantity, unit: "g" };
  if (item.unit === "kg") return { grams: item.quantity * 1000, unit: "kg" };
  const portions = toPortionGrams(food.portions);
  try {
    const grams = toGrams(item.quantity, item.unit as PortionUnit, portions);
    return { grams, unit: item.unit };
  } catch {
    throw new Error(`UNIT_NOT_DEFINED:${item.unit}`);
  }
}

/** Snapshot nutrients per 100 g → scaled to the logged amount (health engine). */
function computeItemNutrition(food: FoodForMeal, grams: number) {
  const per100g = {
    kcal: food.nutrients.get("energy_kcal") ?? 0,
    proteinG: food.nutrients.get("protein_g") ?? 0,
    carbsG: food.nutrients.get("carbs_g") ?? 0,
    fatG: food.nutrients.get("fat_g") ?? 0,
    fiberG: food.nutrients.get("fiber_g") ?? 0,
  };
  return scaleNutrients(per100g, grams);
}

/** One prepared line of a meal: the food, its grams, and its frozen name. */
interface PreparedItem {
  item: ValidatedMealItem;
  food: FoodForMeal | null;
  grams: number;
  unit: string;
  nameSnapshot: string;
}

/**
 * Resolve every item of a meal WITHOUT writing anything.
 *
 * This is the one place where a meal's numbers are worked out: the same
 * function serves the preview (the user sees the numbers before confirming)
 * and the log itself, so the two can never disagree.
 */
async function prepareMealItems(
  userId: string,
  meal: ValidatedMeal,
): Promise<{ ok: true; value: PreparedItem[] } | { ok: false; code: string; messageFa: string }> {
  const prepared: PreparedItem[] = [];

  for (const item of meal.items) {
    if (!item.foodItemId) {
      // Free-text item: no reference numbers exist, so nothing is invented.
      prepared.push({
        item,
        food: null,
        grams: item.amountGrams,
        unit: item.unit,
        nameSnapshot: item.customNameFa ?? "غذای بدون نام",
      });
      continue;
    }
    const food = await loadFoodForMeal(item.foodItemId, userId);
    if (!food) {
      return { ok: false, code: "FOOD_NOT_FOUND", messageFa: "یکی از غذاهای وعده پیدا نشد." };
    }
    let resolved: { grams: number; unit: string };
    try {
      resolved = resolveGrams(food, item);
    } catch {
      return {
        ok: false,
        code: "UNIT_NOT_ALLOWED",
        messageFa: `واحد «${item.unit}» برای این غذا تعریف نشده است؛ واحدها مخصوص هر غذا هستند.`,
      };
    }
    prepared.push({
      item,
      food,
      grams: resolved.grams,
      unit: resolved.unit,
      nameSnapshot: food.nameFa,
    });
  }

  return { ok: true, value: prepared };
}

/** The numbers of one prepared line — always from the reference database. */
function nutritionOf(entry: PreparedItem) {
  return entry.food
    ? computeItemNutrition(entry.food, entry.grams)
    : { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 };
}

export interface MealComputationItem {
  foodItemId: string | null;
  nameFa: string;
  quantity: number;
  unit: string;
  amountGrams: number;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
}

export interface MealComputation {
  items: MealComputationItem[];
  totals: { kcal: number; proteinG: number; carbsG: number; fatG: number; fiberG: number };
}

/**
 * Work out what a meal comes to — without logging it.
 *
 * The photo flow needs this for the "confirm" screen: the user sees the
 * real numbers of the list they corrected BEFORE the meal exists. Nothing
 * is written here; the numbers come from the same reference rows the
 * logged meal would use.
 */
export async function computeMealNutrition(
  userId: string,
  input: MealInput,
): Promise<MealResult<MealComputation>> {
  const validation = validateMealInput(input);
  if (!validation.valid || !validation.meal) {
    return {
      ok: false,
      code: "VALIDATION_ERROR",
      messageFa: "اطلاعات وعده کامل نیست.",
      details: validation.issues,
    };
  }

  const prepared = await prepareMealItems(userId, validation.meal);
  if (!prepared.ok) return prepared;

  const items = prepared.value.map((entry) => {
    const nutrition = nutritionOf(entry);
    return {
      foodItemId: entry.food?.id ?? null,
      nameFa: entry.nameSnapshot,
      quantity: entry.item.quantity,
      unit: entry.unit,
      amountGrams: entry.grams,
      ...nutrition,
    };
  });

  const totals = items.reduce(
    (sum, item) => ({
      kcal: sum.kcal + item.kcal,
      proteinG: sum.proteinG + item.proteinG,
      carbsG: sum.carbsG + item.carbsG,
      fatG: sum.fatG + item.fatG,
      fiberG: sum.fiberG + item.fiberG,
    }),
    { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 },
  );

  return { ok: true, value: { items, totals } };
}

/**
 * Create a meal with its items.
 * Nutrition is recomputed server-side; the client cannot send numbers.
 */
export async function createMeal(userId: string, input: MealInput): Promise<MealResult<MealView>> {
  const validation = validateMealInput(input);
  if (!validation.valid || !validation.meal) {
    return {
      ok: false,
      code: "VALIDATION_ERROR",
      messageFa: "اطلاعات وعده کامل نیست.",
      details: validation.issues,
    };
  }
  const meal = validation.meal;

  const db = getDb();
  const preparation = await prepareMealItems(userId, meal);
  if (!preparation.ok) return preparation;
  const prepared = preparation.value;

  const mealId = crypto.randomUUID();
  const now = new Date();
  await db.insert(mealLogs).values({
    id: mealId,
    userId,
    mealType: meal.mealType,
    loggedAt: meal.loggedAt,
    source: meal.source,
    notes: meal.notes,
    createdAt: now,
    updatedAt: now,
  });

  const rows = prepared.map((entry, index) => {
    const nutrition = nutritionOf(entry);
    return {
      id: `${mealId}__item_${index}`,
      mealLogId: mealId,
      foodItemId: entry.food?.id ?? null,
      // Name is frozen here so a later rename never rewrites history.
      customNameFa: entry.food ? null : entry.nameSnapshot,
      quantity: entry.item.quantity,
      unit: entry.unit,
      amountGrams: entry.grams,
      kcalSnapshot: nutrition.kcal,
      proteinGSnapshot: nutrition.proteinG,
      carbsGSnapshot: nutrition.carbsG,
      fatGSnapshot: nutrition.fatG,
      fiberGSnapshot: nutrition.fiberG,
      createdAt: now,
    };
  });
  await db.insert(mealLogItems).values(rows);

  const view = await loadMealView(mealId, userId);
  return { ok: true, value: view! };
}

/** Update an existing meal (same rules as create: numbers recomputed). */
export async function updateMeal(
  userId: string,
  mealId: string,
  input: MealInput,
): Promise<MealResult<MealView>> {
  const db = getDb();
  const [existing] = await db.select().from(mealLogs).where(eq(mealLogs.id, mealId)).limit(1);
  if (!existing || existing.userId !== userId) {
    return { ok: false, code: "NOT_FOUND", messageFa: "وعده پیدا نشد." };
  }
  await db.delete(mealLogItems).where(eq(mealLogItems.mealLogId, mealId));

  const validation = validateMealInput(input);
  if (!validation.valid || !validation.meal) {
    return {
      ok: false,
      code: "VALIDATION_ERROR",
      messageFa: "اطلاعات وعده کامل نیست.",
      details: validation.issues,
    };
  }
  const meal = validation.meal;

  const prepared: Array<{
    item: ValidatedMealItem;
    food: FoodForMeal | null;
    grams: number;
    unit: string;
    nameSnapshot: string;
  }> = [];
  for (const item of meal.items) {
    if (!item.foodItemId) {
      prepared.push({
        item,
        food: null,
        grams: item.amountGrams,
        unit: item.unit,
        nameSnapshot: item.customNameFa ?? "غذای بدون نام",
      });
      continue;
    }
    const food = await loadFoodForMeal(item.foodItemId, userId);
    if (!food) {
      return { ok: false, code: "FOOD_NOT_FOUND", messageFa: "یکی از غذاهای وعده پیدا نشد." };
    }
    let resolved: { grams: number; unit: string };
    try {
      resolved = resolveGrams(food, item);
    } catch {
      return {
        ok: false,
        code: "UNIT_NOT_ALLOWED",
        messageFa: `واحد «${item.unit}» برای این غذا تعریف نشده است؛ واحدها مخصوص هر غذا هستند.`,
      };
    }
    prepared.push({ item, food, grams: resolved.grams, unit: resolved.unit, nameSnapshot: food.nameFa });
  }

  await db
    .update(mealLogs)
    .set({
      mealType: meal.mealType,
      loggedAt: meal.loggedAt,
      source: meal.source,
      notes: meal.notes,
      updatedAt: new Date(),
    })
    .where(eq(mealLogs.id, mealId));

  const now = new Date();
  await db.insert(mealLogItems).values(
    prepared.map((entry, index) => {
      const nutrition = entry.food
        ? computeItemNutrition(entry.food, entry.grams)
        : { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 };
      return {
        id: `${mealId}__item_${index}`,
        mealLogId: mealId,
        foodItemId: entry.food?.id ?? null,
        customNameFa: entry.food ? null : entry.nameSnapshot,
        quantity: entry.item.quantity,
        unit: entry.unit,
        amountGrams: entry.grams,
        kcalSnapshot: nutrition.kcal,
        proteinGSnapshot: nutrition.proteinG,
        carbsGSnapshot: nutrition.carbsG,
        fatGSnapshot: nutrition.fatG,
        fiberGSnapshot: nutrition.fiberG,
        createdAt: now,
      };
    }),
  );

  const view = await loadMealView(mealId, userId);
  return { ok: true, value: view! };
}

/** Delete a meal and its items. */
export async function deleteMeal(userId: string, mealId: string): Promise<MealResult<{ id: string }>> {
  const db = getDb();
  const [existing] = await db.select().from(mealLogs).where(eq(mealLogs.id, mealId)).limit(1);
  if (!existing || existing.userId !== userId) {
    return { ok: false, code: "NOT_FOUND", messageFa: "وعده پیدا نشد." };
  }
  await db.delete(mealLogItems).where(eq(mealLogItems.mealLogId, mealId));
  await db.delete(mealLogs).where(eq(mealLogs.id, mealId));
  return { ok: true, value: { id: mealId } };
}

/** All meals of one calendar day (in the user's timezone). */
export async function getMealsByDay(
  userId: string,
  date: string,
  timeZone = "Asia/Tehran",
): Promise<MealView[]> {
  const db = getDb();
  const { start, end } = dayBoundsUtc(date, timeZone);
  const meals = await db
    .select()
    .from(mealLogs)
    .where(and(eq(mealLogs.userId, userId), gte(mealLogs.loggedAt, start), lt(mealLogs.loggedAt, end)))
    .orderBy(asc(mealLogs.loggedAt));

  const views: MealView[] = [];
  for (const meal of meals) {
    const view = await loadMealView(meal.id, userId);
    if (view) views.push(view);
  }
  return views;
}

/** Load one meal with its items and totals. */
export async function loadMealView(mealId: string, userId: string): Promise<MealView | null> {
  const db = getDb();
  const [meal] = await db.select().from(mealLogs).where(eq(mealLogs.id, mealId)).limit(1);
  if (!meal || meal.userId !== userId) return null;

  const items = await db.select().from(mealLogItems).where(eq(mealLogItems.mealLogId, mealId));
  const foodIds = items.map((i) => i.foodItemId).filter((id): id is string => id != null);
  const foods = foodIds.length
    ? await db.select().from(foodItems).where(inArray(foodItems.id, foodIds))
    : [];
  const foodById = new Map(foods.map((f) => [f.id, f]));

  const itemViews: MealItemView[] = items.map((item) => {
    const food = item.foodItemId ? foodById.get(item.foodItemId) : undefined;
    return {
      id: item.id,
      foodItemId: item.foodItemId,
      nameFa: food?.nameFa ?? item.customNameFa ?? "غذای حذف‌شده",
      nameEn: food?.nameEn ?? null,
      quantity: item.quantity,
      unit: item.unit,
      amountGrams: item.amountGrams,
      kcal: item.kcalSnapshot,
      proteinG: item.proteinGSnapshot,
      carbsG: item.carbsGSnapshot,
      fatG: item.fatGSnapshot,
      fiberG: item.fiberGSnapshot,
    };
  });

  const totals = itemViews.reduce(
    (acc, item) => ({
      kcal: acc.kcal + item.kcal,
      proteinG: acc.proteinG + item.proteinG,
      carbsG: acc.carbsG + item.carbsG,
      fatG: acc.fatG + item.fatG,
      fiberG: acc.fiberG + item.fiberG,
    }),
    { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 },
  );

  return {
    id: meal.id,
    mealType: meal.mealType as MealType,
    loggedAt: meal.loggedAt.toISOString(),
    source: meal.source,
    notes: meal.notes,
    items: itemViews,
    totals,
  };
}

/**
 * Copy a day's meals to another day (the "copy yesterday" shortcut).
 * Nutrition is recomputed from the reference DB, so copies stay accurate.
 */
export async function copyMeals(
  userId: string,
  fromDate: string,
  toDate: string,
  timeZone = "Asia/Tehran",
): Promise<MealResult<{ copied: number; meals: MealView[] }>> {
  const source = await getMealsByDay(userId, fromDate, timeZone);
  if (source.length === 0) {
    return { ok: false, code: "NO_SOURCE_MEALS", messageFa: "در این روز وعده‌ای برای کپی وجود ندارد." };
  }
  const db = getDb();
  const { start, end } = dayBoundsUtc(toDate, timeZone);
  const span = end.getTime() - start.getTime();

  const copied: MealView[] = [];
  for (const meal of source) {
    const loggedAt = new Date(start.getTime() + (new Date(meal.loggedAt).getTime() % span));
    const result = await createMeal(userId, {
      mealType: meal.mealType,
      loggedAt: loggedAt.toISOString(),
      source: meal.source,
      notes: meal.notes,
      items: meal.items.map((item) => ({
        foodItemId: item.foodItemId,
        customNameFa: item.foodItemId ? null : item.nameFa,
        quantity: item.quantity,
        unit: item.unit,
        amountGrams: item.amountGrams,
      })),
    });
    if (result.ok) copied.push(result.value);
  }
  void db;
  return { ok: true, value: { copied: copied.length, meals: copied } };
}

export interface UserFoodInput {
  nameFa?: string;
  nameEn?: string | null;
  category?: string;
  preparationMethod?: string;
  aliases?: string[];
  /** Nutrients per 100 g — the same basis as every other food (spec 5.3). */
  kcalPer100g?: number;
  proteinPer100g?: number;
  carbsPer100g?: number;
  fatPer100g?: number;
  fiberPer100g?: number;
  /** Units the user wants for this food, e.g. [{ unit: "piece", labelFa: "عدد", gramsPerUnit: 90 }]. */
  portions?: Array<{ unit: string; labelFa?: string; gramsPerUnit?: number | null }>;
}

/**
 * Create a food owned by the user (P1-T05: «ثبت غذای شخصی»).
 * User foods live in the same tables but carry owner_user_id and are marked
 * "user_created" so they never mix with the reference database (spec 14.5).
 */
export async function createUserFood(
  userId: string,
  input: UserFoodInput,
): Promise<MealResult<{ id: string; nameFa: string }>> {
  const nameFa = typeof input.nameFa === "string" ? input.nameFa.trim() : "";
  if (!nameFa) return { ok: false, code: "VALIDATION_ERROR", messageFa: "نام غذا را بنویسید." };

  const numbers = {
    kcal: Number(input.kcalPer100g ?? 0),
    proteinG: Number(input.proteinPer100g ?? 0),
    carbsG: Number(input.carbsPer100g ?? 0),
    fatG: Number(input.fatPer100g ?? 0),
    fiberG: Number(input.fiberPer100g ?? 0),
  };
  for (const [key, value] of Object.entries(numbers)) {
    if (!Number.isFinite(value) || value < 0) {
      return { ok: false, code: "VALIDATION_ERROR", messageFa: `مقدار «${key}» معتبر نیست.` };
    }
  }
  const atwater = 4 * numbers.proteinG + 4 * numbers.carbsG + 9 * numbers.fatG;
  if (numbers.kcal > 0 && Math.abs(numbers.kcal - atwater) > Math.max(20, 0.2 * atwater)) {
    return {
      ok: false,
      code: "VALIDATION_ERROR",
      messageFa: "کالری با پروتئین/کربوهیدرات/چربی هم‌خوانی ندارد.",
    };
  }

  const db = getDb();
  const id = `ufood_${crypto.randomUUID()}`;
  const now = new Date();
  const category = input.category ?? "prepared";
  const preparationMethod = input.preparationMethod ?? "raw";

  await db.insert(foodItems).values({
    id,
    nameFa,
    nameEn: input.nameEn?.trim() || null,
    searchKey: faSearchKey(nameFa),
    imageUrl: null,
    category,
    preparationMethod,
    ownerUserId: userId,
    visibility: "user_private",
    verificationStatus: "user_created",
    verifiedBy: null,
    sourceId: SOURCE_USER,
    sourceRef: null,
    sourceVersion: "user-v1",
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });

  const nutrientRows: Array<[string, number, string]> = [
    ["energy_kcal", numbers.kcal, "kcal"],
    ["protein_g", numbers.proteinG, "g"],
    ["carbs_g", numbers.carbsG, "g"],
    ["fat_g", numbers.fatG, "g"],
    ["fiber_g", numbers.fiberG, "g"],
  ];
  await db.insert(foodNutrients).values(
    nutrientRows.map(([key, amount, unit]) => ({
      id: `${id}__${key}`,
      foodItemId: id,
      nutrientKey: key,
      amountPer100g: amount,
      unit,
      sourceId: SOURCE_USER,
      sourceVersion: "user-v1",
      confidence: "medium",
      createdAt: now,
      updatedAt: now,
    })),
  );

  const portions = Array.isArray(input.portions) ? input.portions : [];
  const validPortions = portions
    .filter((p) => p.unit && p.gramsPerUnit && p.gramsPerUnit > 0)
    .map((p, index) => ({
      id: `${id}__${p.unit}`,
      foodItemId: id,
      unit: p.unit,
      labelFa: p.labelFa ?? p.unit,
      gramsPerUnit: p.gramsPerUnit,
      mlPerUnit: null,
      isDefault: index === 0,
      createdAt: now,
    }));
  // Every food needs at least one usable unit (spec 5.4); default is grams.
  if (validPortions.length === 0) {
    await db.insert(foodPortions).values({
      id: `${id}__g`,
      foodItemId: id,
      unit: "g",
      labelFa: "گرم",
      gramsPerUnit: 1,
      mlPerUnit: null,
      isDefault: true,
      createdAt: now,
    });
  } else {
    await db.insert(foodPortions).values(validPortions);
  }

  const aliasTexts = Array.isArray(input.aliases) ? input.aliases : [];
  const aliasRows = Array.from(new Set([...aliasTexts, nameFa]))
    .map((alias) => alias.trim())
    .filter(Boolean)
    .map((alias, index) => ({
      id: `${id}__alias_${index}`,
      foodItemId: id,
      alias,
      normalizedAlias: normalizeFaText(alias),
      searchKey: faSearchKey(alias),
      createdAt: now,
    }));
  if (aliasRows.length > 0) await db.insert(foodAliases).values(aliasRows);

  return { ok: true, value: { id, nameFa } };
}

/** Source list is exposed for the admin/editor screens later. */
export async function listFoodSources() {
  const db = getDb();
  return db.select().from(foodSources);
}
