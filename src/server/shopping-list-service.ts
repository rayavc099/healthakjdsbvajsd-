/**
 * P2-T04 — the shopping list service.
 *
 * The list is built from the week's plan: the ingredients of every planned
 * recipe, scaled to the planned servings, merged into one line per food and
 * grouped by category. What the user says they have at home is subtracted,
 * and the user can tick a line off.
 *
 * Two private tables back this (migration `0005`):
 *   - `user_pantry_items` — the user's own note about their kitchen;
 *   - `shopping_list_checks` — the ticks of ONE week's list.
 *
 * Neither table touches the global reference food database, and neither is
 * visible to any other user.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/data/db";
import * as schema from "@/data/schema";
import { jalaliWeekDates, jalaliWeekStartIso } from "@/lib/meal-plan";
import {
  buildShoppingLines,
  groupByCategory,
  summarizeShoppingList,
  type ShoppingCategoryGroup,
  type ShoppingLine,
  type ShoppingListSummary,
} from "@/lib/shopping-list";
import { loadRecipes, type RecipeDetail } from "./recipe-service";

export interface ShoppingListView {
  /** The Saturday of the week this list belongs to. */
  startDate: string;
  endDate: string;
  /** The lines, grouped by category, in shopping order. */
  categories: ShoppingCategoryGroup[];
  /** Every line, flat. */
  lines: ShoppingLine[];
  summary: ShoppingListSummary;
  /** How many planned recipes the list was built from. */
  plannedRecipeCount: number;
  /** True when the week has no plan at all. */
  empty: boolean;
}

export interface PantryItemView {
  foodItemId: string;
  nameFa: string;
  category: string | null;
  amountGrams: number;
}

/**
 * The shopping list of a week.
 *
 * The grams come from the plan's recipes, which come from the reference
 * foods — a plan entry of two portions contributes twice the ingredients of
 * one portion.
 */
export async function getShoppingList(
  userId: string,
  startDate: string,
): Promise<ShoppingListView> {
  const start = jalaliWeekStartIso(startDate);
  const dates = jalaliWeekDates(start);

  const db = getDb();
  const entries = await db
    .select()
    .from(schema.mealPlanEntries)
    .where(eq(schema.mealPlanEntries.userId, userId))
    .orderBy(asc(schema.mealPlanEntries.sortOrder));

  const weekEntries = entries.filter((row) => dates.includes(row.plannedDate));

  const pantryRows = await db
    .select()
    .from(schema.userPantryItems)
    .where(eq(schema.userPantryItems.userId, userId));

  const checkedRows = await db
    .select()
    .from(schema.shoppingListChecks)
    .where(
      and(
        eq(schema.shoppingListChecks.userId, userId),
        eq(schema.shoppingListChecks.startDate, start),
      ),
    );

  const pantry = new Map<string, number>();
  for (const row of pantryRows) pantry.set(row.foodItemId, row.amountGrams);
  const checked = new Set<string>(checkedRows.map((row) => row.foodItemId));

  // The recipes of the week, loaded ONCE. `getRecipe` reloads the whole
  // library, so calling it per plan entry would be an N+1 over 21 entries.
  const weekRecipeIds = new Set(
    weekEntries.map((entry) => entry.recipeId).filter((id): id is string => !!id),
  );
  const recipesById = new Map<string, RecipeDetail>();
  if (weekRecipeIds.size > 0) {
    const published = await loadRecipes({ status: "published" });
    for (const recipe of published) {
      if (weekRecipeIds.has(recipe.id)) recipesById.set(recipe.id, recipe);
    }
    const missing = [...weekRecipeIds].filter((id) => !recipesById.has(id));
    if (missing.length > 0) {
      const drafts = await loadRecipes({ status: "draft" });
      for (const recipe of drafts) {
        if (missing.includes(recipe.id)) recipesById.set(recipe.id, recipe);
      }
    }
  }

  // The ingredients of every planned recipe, scaled to the planned servings.
  const ingredients: Array<{
    foodItemId: string;
    nameFa: string;
    amountGrams: number;
    category: string | null;
    recipeId: string;
  }> = [];
  const plannedRecipeIds = new Set<string>();

  for (const entry of weekEntries) {
    if (!entry.recipeId) continue;
    const recipe = recipesById.get(entry.recipeId);
    if (!recipe) continue;
    plannedRecipeIds.add(recipe.id);
    const servings = entry.servings > 0 ? entry.servings : 1;
    const recipeServings = recipe.servings > 0 ? recipe.servings : 1;

    for (const ingredient of recipe.ingredients) {
      const food = ingredient.foodNameFa;
      ingredients.push({
        foodItemId: ingredient.foodItemId,
        nameFa: ingredient.ingredientNameFa || food,
        // The recipe's grams are for the whole dish; one portion is a share
        // of it, and the plan may hold several portions.
        amountGrams: (ingredient.amountGrams / recipeServings) * servings,
        category: null,
        recipeId: recipe.id,
      });
    }
  }

  // The categories of every food of the week, in ONE query.
  const categories = await foodCategories(
    ingredients.map((ingredient) => ingredient.foodItemId),
  );
  for (const ingredient of ingredients) {
    ingredient.category = categories.get(ingredient.foodItemId) ?? null;
  }

  const lines = buildShoppingLines(ingredients, { pantry, checked });

  return {
    startDate: start,
    endDate: dates[6],
    categories: groupByCategory(lines),
    lines,
    summary: summarizeShoppingList(lines),
    plannedRecipeCount: plannedRecipeIds.size,
    empty: lines.length === 0,
  };
}

/** The categories of the reference foods — used to group the list. */
async function foodCategories(foodItemIds: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(foodItemIds)];
  if (unique.length === 0) return new Map();

  const db = getDb();
  const rows = await db
    .select({ id: schema.foodItems.id, category: schema.foodItems.category })
    .from(schema.foodItems)
    .where(inArray(schema.foodItems.id, unique));

  return new Map(rows.map((row) => [row.id, row.category]));
}

/* ------------------------------------------------------------- the pantry */

export type PantryResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; messageFa: string; details?: unknown };

/** The foods the user says they have at home. */
export async function getPantry(userId: string): Promise<PantryItemView[]> {
  const db = getDb();
  const rows = await db
    .select({
      foodItemId: schema.userPantryItems.foodItemId,
      amountGrams: schema.userPantryItems.amountGrams,
      nameFa: schema.foodItems.nameFa,
      category: schema.foodItems.category,
    })
    .from(schema.userPantryItems)
    .innerJoin(schema.foodItems, eq(schema.foodItems.id, schema.userPantryItems.foodItemId))
    .where(eq(schema.userPantryItems.userId, userId))
    .orderBy(asc(schema.foodItems.nameFa));

  return rows.map((row) => ({
    foodItemId: row.foodItemId,
    nameFa: row.nameFa,
    category: row.category,
    amountGrams: row.amountGrams,
  }));
}

/**
 * Record what the user has at home.
 *
 * The amount is the user's own note — it is never compared against a
 * reference number and never changes a recipe's nutrition. The list simply
 * subtracts it.
 */
export async function setPantryItem(
  userId: string,
  foodItemId: string,
  amountGrams: number,
): Promise<PantryResult<PantryItemView>> {
  if (!foodItemId || !foodItemId.trim()) {
    return { ok: false, code: "VALIDATION_ERROR", messageFa: "غذای موجودی انتخاب نشده است." };
  }
  const grams = Number(amountGrams);
  if (!Number.isFinite(grams) || grams < 0) {
    return { ok: false, code: "VALIDATION_ERROR", messageFa: "مقدار موجودی معتبر نیست." };
  }

  const db = getDb();
  const [food] = await db
    .select({ id: schema.foodItems.id, nameFa: schema.foodItems.nameFa, category: schema.foodItems.category })
    .from(schema.foodItems)
    .where(eq(schema.foodItems.id, foodItemId.trim()))
    .limit(1);
  if (!food) {
    return { ok: false, code: "NOT_FOUND", messageFa: "غذا پیدا نشد." };
  }

  const [existing] = await db
    .select({ id: schema.userPantryItems.id })
    .from(schema.userPantryItems)
    .where(
      and(
        eq(schema.userPantryItems.userId, userId),
        eq(schema.userPantryItems.foodItemId, foodItemId.trim()),
      ),
    )
    .limit(1);

  if (existing) {
    await db
      .update(schema.userPantryItems)
      .set({ amountGrams: grams, updatedAt: new Date() })
      .where(eq(schema.userPantryItems.id, existing.id));
  } else {
    await db.insert(schema.userPantryItems).values({
      id: crypto.randomUUID(),
      userId,
      foodItemId: foodItemId.trim(),
      amountGrams: grams,
    });
  }

  return {
    ok: true,
    value: {
      foodItemId: food.id,
      nameFa: food.nameFa,
      category: food.category,
      amountGrams: grams,
    },
  };
}

/** Remove a food from the declared pantry. */
export async function removePantryItem(
  userId: string,
  foodItemId: string,
): Promise<PantryResult<{ foodItemId: string }>> {
  const db = getDb();
  await db
    .delete(schema.userPantryItems)
    .where(
      and(
        eq(schema.userPantryItems.userId, userId),
        eq(schema.userPantryItems.foodItemId, foodItemId),
      ),
    );
  return { ok: true, value: { foodItemId } };
}

/* ---------------------------------------------------------- the check-off */

/**
 * Tick a line off — or untick it.
 *
 * The tick belongs to ONE week's list, so next week's list starts fresh.
 */
export async function toggleShoppingCheck(
  userId: string,
  startDate: string,
  foodItemId: string,
  checked: boolean,
): Promise<PantryResult<{ foodItemId: string; checked: boolean }>> {
  const start = jalaliWeekStartIso(startDate);
  const db = getDb();

  const [existing] = await db
    .select({ id: schema.shoppingListChecks.id })
    .from(schema.shoppingListChecks)
    .where(
      and(
        eq(schema.shoppingListChecks.userId, userId),
        eq(schema.shoppingListChecks.startDate, start),
        eq(schema.shoppingListChecks.foodItemId, foodItemId),
      ),
    )
    .limit(1);

  if (checked) {
    if (!existing) {
      await db.insert(schema.shoppingListChecks).values({
        id: crypto.randomUUID(),
        userId,
        startDate: start,
        foodItemId,
      });
    }
  } else if (existing) {
    await db
      .delete(schema.shoppingListChecks)
      .where(eq(schema.shoppingListChecks.id, existing.id));
  }

  return { ok: true, value: { foodItemId, checked } };
}
