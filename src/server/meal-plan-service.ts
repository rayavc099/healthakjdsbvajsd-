/**
 * P2-T02 / P2-T03 — the meal plan.
 *
 * A plan entry says "on this day, at this meal slot, I intend to eat this
 * recipe". The plan is a PLAN, not a record of what was eaten: the real
 * meal always wins (spec 6.3 — a plan never blocks or overwrites reality,
 * and a real meal never produces an error just because the plan said
 * something else).
 *
 * The kcal stored on an entry is a SNAPSHOT of what the recipe costs today,
 * so the week view can show a total without recomputing every recipe on
 * every render. The live value is still always recomputed from the
 * reference foods by `getRecipe` — the snapshot is only a convenience for
 * the plan list, and a recipe's own nutrition is never stored.
 */
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { getDb } from "@/data/db";
import * as schema from "@/data/schema";
import { isMealType, MEAL_TYPES, type MealType } from "@/lib/meal";
import {
  buildWeekDraft,
  findSwapCandidates,
  isValidIsoDate,
  jalaliWeekDates,
  jalaliWeekStartIso,
  planAllergenConflicts,
  planTotals,
  weekdayIndex,
  weekdayNameFa,
  type PlanTotalsInput,
  type SwapCandidate,
} from "@/lib/meal-plan";
import { matchUserAllergens, type NutrientSet, type RecipeAllergen } from "@/lib/recipe";
import { getRecipe, listRecipes } from "./recipe-service";
import { getUserAllergies } from "./profile-service";

export interface MealPlanEntryInput {
  /** YYYY-MM-DD. */
  plannedDate: string;
  mealType: string;
  recipeId: string;
  /** How many servings of the recipe. Defaults to 1. */
  servings?: number | null;
}

export interface MealPlanEntryView {
  id: string;
  plannedDate: string;
  mealType: MealType;
  recipeId: string | null;
  foodItemId: string | null;
  titleFa: string | null;
  imageUrl: string | null;
  servings: number;
  /** kcal of the planned servings, snapshotted when the entry was added. */
  kcalSnapshot: number | null;
  status: string;
}

export type MealPlanResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; messageFa: string; details?: unknown };

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar date, not just a well-shaped string. */
export function isValidPlanDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.toISOString().slice(0, 10) === value;
}

/* ------------------------------------------------------------- single entry */

/**
 * Add a recipe to the plan for one day and meal slot.
 *
 * The kcal snapshot is computed from the reference foods at the moment the
 * entry is added; the recipe's own nutrition stays in the database.
 */
export async function addRecipeToPlan(
  userId: string,
  input: MealPlanEntryInput,
): Promise<MealPlanResult<MealPlanEntryView>> {
  const plannedDate = (input.plannedDate ?? "").trim();
  if (!isValidPlanDate(plannedDate)) {
    return { ok: false, code: "VALIDATION_ERROR", messageFa: "تاریخ برنامه معتبر نیست." };
  }
  if (!isMealType(input.mealType)) {
    return {
      ok: false,
      code: "VALIDATION_ERROR",
      messageFa: `نوع وعده باید یکی از این‌ها باشد: ${MEAL_TYPES.join("، ")}.`,
    };
  }
  const servings = input.servings == null ? 1 : Number(input.servings);
  if (!Number.isFinite(servings) || servings <= 0) {
    return { ok: false, code: "VALIDATION_ERROR", messageFa: "تعداد پرس باید عددی مثبت باشد." };
  }

  const recipe = await getRecipe(input.recipeId);
  if (!recipe) {
    return { ok: false, code: "NOT_FOUND", messageFa: "رسپی پیدا نشد." };
  }

  const db = getDb();
  const [existing] = await db
    .select({ id: schema.mealPlanEntries.id })
    .from(schema.mealPlanEntries)
    .where(
      and(
        eq(schema.mealPlanEntries.userId, userId),
        eq(schema.mealPlanEntries.plannedDate, plannedDate),
        eq(schema.mealPlanEntries.mealType, input.mealType),
        eq(schema.mealPlanEntries.recipeId, input.recipeId),
      ),
    )
    .limit(1);

  const [last] = await db
    .select({ sortOrder: schema.mealPlanEntries.sortOrder })
    .from(schema.mealPlanEntries)
    .where(
      and(
        eq(schema.mealPlanEntries.userId, userId),
        eq(schema.mealPlanEntries.plannedDate, plannedDate),
      ),
    )
    .orderBy(asc(schema.mealPlanEntries.sortOrder))
    .limit(1);

  const kcalSnapshot = recipe.perServing.kcal * servings;
  const id = existing?.id ?? crypto.randomUUID();
  const sortOrder = (last?.sortOrder ?? -1) + 1;

  if (existing) {
    await db
      .update(schema.mealPlanEntries)
      .set({ servings, kcalSnapshot, status: "planned", updatedAt: new Date() })
      .where(eq(schema.mealPlanEntries.id, existing.id));
  } else {
    await db.insert(schema.mealPlanEntries).values({
      id,
      userId,
      plannedDate,
      mealType: input.mealType,
      recipeId: input.recipeId,
      servings,
      kcalSnapshot,
      status: "planned",
      sortOrder,
    });
  }

  return {
    ok: true,
    value: {
      id,
      plannedDate,
      mealType: input.mealType as MealType,
      recipeId: input.recipeId,
      foodItemId: null,
      titleFa: recipe.titleFa,
      imageUrl: recipe.imageUrl,
      servings,
      kcalSnapshot,
      status: "planned",
    },
  };
}

/** The plan entries of one day, with the recipe titles resolved. */
export async function getPlanEntriesForDate(
  userId: string,
  plannedDate: string,
): Promise<MealPlanEntryView[]> {
  if (!isValidPlanDate(plannedDate)) return [];

  const db = getDb();
  const rows = await db
    .select()
    .from(schema.mealPlanEntries)
    .where(
      and(
        eq(schema.mealPlanEntries.userId, userId),
        eq(schema.mealPlanEntries.plannedDate, plannedDate),
      ),
    )
    .orderBy(asc(schema.mealPlanEntries.sortOrder));

  const recipeIds = rows.map((r) => r.recipeId).filter((id): id is string => Boolean(id));
  const titles = new Map<string, { titleFa: string; imageUrl: string | null }>();
  for (const recipeId of recipeIds) {
    const recipe = await getRecipe(recipeId);
    if (recipe) titles.set(recipeId, { titleFa: recipe.titleFa, imageUrl: recipe.imageUrl });
  }

  return rows.map((row) => ({
    id: row.id,
    plannedDate: row.plannedDate,
    mealType: row.mealType as MealType,
    recipeId: row.recipeId,
    foodItemId: row.foodItemId,
    titleFa: row.recipeId ? (titles.get(row.recipeId)?.titleFa ?? null) : null,
    imageUrl: row.recipeId ? (titles.get(row.recipeId)?.imageUrl ?? null) : null,
    servings: row.servings,
    kcalSnapshot: row.kcalSnapshot,
    status: row.status,
  }));
}

/** Remove a plan entry the user no longer wants. */
export async function removePlanEntry(
  userId: string,
  entryId: string,
): Promise<MealPlanResult<{ id: string }>> {
  const db = getDb();
  const [row] = await db
    .select({ id: schema.mealPlanEntries.id })
    .from(schema.mealPlanEntries)
    .where(
      and(eq(schema.mealPlanEntries.id, entryId), eq(schema.mealPlanEntries.userId, userId)),
    )
    .limit(1);
  if (!row) {
    return { ok: false, code: "NOT_FOUND", messageFa: "برنامه پیدا نشد." };
  }
  await db.delete(schema.mealPlanEntries).where(eq(schema.mealPlanEntries.id, entryId));
  return { ok: true, value: { id: entryId } };
}

/* ---------------------------------------------------- the week (P2-T03) */

export interface PlanEntryDetail extends MealPlanEntryView {
  /** The live nutrition of ONE serving, computed from the reference foods. */
  perServing: NutrientSet;
  /** The nutrition of the planned servings (per serving × servings). */
  planned: NutrientSet;
  /** False when the recipe's nutrition could not be computed. */
  hasNutrition: boolean;
  allergens: RecipeAllergen[];
  totalMinutes: number | null;
  difficulty: string | null;
}

export interface PlanDayView {
  date: string;
  /** شنبه … جمعه */
  weekdayFa: string;
  /** 0 = Saturday … 6 = Friday */
  weekdayIndex: number;
  entries: PlanEntryDetail[];
  totals: PlanTotalsInput;
  /** The user's daily energy target, or null when they have no goal yet. */
  targetKcal: number | null;
  /** targetKcal − totals.kcal. Null when there is no target. */
  remainingKcal: number | null;
  entriesWithoutNutrition: number;
}

export interface PlanWeekView {
  /** The Saturday the week starts on. */
  startDate: string;
  endDate: string;
  days: PlanDayView[];
  totals: PlanTotalsInput;
  targetKcal: number | null;
  /** The allergens of the week that conflict with the user's own allergies. */
  allergenConflicts: ReturnType<typeof planAllergenConflicts>;
  /** True when the user has a goal, so the totals have something to compare to. */
  hasCalorieTarget: boolean;
}

/** The user's stored goal kcal — the authority for the daily target (spec 14.5). */
async function getUserGoalKcal(userId: string): Promise<number | null> {
  const db = getDb();
  const [goal] = await db
    .select({ goalKcal: schema.userGoals.goalKcal })
    .from(schema.userGoals)
    .where(and(eq(schema.userGoals.userId, userId), isNull(schema.userGoals.supersededAt)))
    .orderBy(asc(schema.userGoals.effectiveFrom))
    .limit(1);
  const kcal = goal?.goalKcal ?? null;
  return kcal != null && kcal > 0 ? kcal : null;
}

/** The user's own allergies, mapped onto the recipe allergen vocabulary. */
export async function getUserRecipeAllergens(userId: string): Promise<RecipeAllergen[]> {
  return matchUserAllergens(await getUserAllergies(userId));
}

/**
 * The whole week: seven days, their entries, their totals and the allergen
 * conflicts.
 *
 * The totals come from the LIVE nutrition of each recipe (computed from the
 * reference foods), not from the stored snapshot, so the week can never show
 * a number the recipe no longer costs.
 */
export async function getWeekPlan(
  userId: string,
  startDate: string,
): Promise<PlanWeekView> {
  const start = jalaliWeekStartIso(startDate);
  const dates = jalaliWeekDates(start);
  const targetKcal = await getUserGoalKcal(userId);
  const userAllergens = await getUserRecipeAllergens(userId);

  const db = getDb();
  const rows = await db
    .select()
    .from(schema.mealPlanEntries)
    .where(
      and(
        eq(schema.mealPlanEntries.userId, userId),
        inArray(schema.mealPlanEntries.plannedDate, dates),
      ),
    )
    .orderBy(asc(schema.mealPlanEntries.sortOrder));

  const days: PlanDayView[] = [];
  const conflicts: ReturnType<typeof planAllergenConflicts> = [];
  const weekEntries: PlanTotalsEntryLike[] = [];

  for (const date of dates) {
    const dayRows = rows.filter((row) => row.plannedDate === date);
    const entries: PlanEntryDetail[] = [];

    for (const row of dayRows) {
      const recipe = row.recipeId ? await getRecipe(row.recipeId) : null;
      if (!recipe) {
        // The recipe is gone; the plan entry stays but says nothing about
        // nutrition rather than inventing a number.
        entries.push({
          id: row.id,
          plannedDate: row.plannedDate,
          mealType: row.mealType as MealType,
          recipeId: row.recipeId,
          foodItemId: row.foodItemId,
          titleFa: null,
          imageUrl: null,
          servings: row.servings,
          kcalSnapshot: row.kcalSnapshot,
          status: row.status,
          perServing: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 },
          planned: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 },
          hasNutrition: false,
          allergens: [],
          totalMinutes: null,
          difficulty: null,
        });
        continue;
      }

      const hasNutrition = recipe.total.kcal > 0;
      const servings = row.servings > 0 ? row.servings : 1;
      entries.push({
        id: row.id,
        plannedDate: row.plannedDate,
        mealType: row.mealType as MealType,
        recipeId: row.recipeId,
        foodItemId: row.foodItemId,
        titleFa: recipe.titleFa,
        imageUrl: recipe.imageUrl,
        servings,
        kcalSnapshot: row.kcalSnapshot,
        status: row.status,
        perServing: recipe.perServing,
        planned: {
          kcal: recipe.perServing.kcal * servings,
          proteinG: recipe.perServing.proteinG * servings,
          carbsG: recipe.perServing.carbsG * servings,
          fatG: recipe.perServing.fatG * servings,
          fiberG: recipe.perServing.fiberG * servings,
        },
        hasNutrition,
        allergens: recipe.allergens,
        totalMinutes: recipe.totalMinutes,
        difficulty: recipe.difficulty,
      });

      weekEntries.push({
        perServing: recipe.perServing,
        servings,
        hasNutrition,
      });
      conflicts.push(
        ...planAllergenConflicts(
          [
            {
              plannedDate: row.plannedDate,
              recipeId: recipe.id,
              recipeTitleFa: recipe.titleFa,
              allergens: recipe.allergens,
            },
          ],
          userAllergens,
        ),
      );
    }

    const dayTotals = planTotals(
      entries.map((e) => ({ perServing: e.perServing, servings: e.servings, hasNutrition: e.hasNutrition })),
    );

    days.push({
      date,
      weekdayFa: weekdayNameFa(date),
      weekdayIndex: weekdayIndex(date),
      entries,
      totals: dayTotals.totals,
      targetKcal,
      remainingKcal: targetKcal != null ? targetKcal - dayTotals.totals.kcal : null,
      entriesWithoutNutrition: dayTotals.entriesWithoutNutrition,
    });
  }

  const weekTotals = planTotals(weekEntries);

  return {
    startDate: start,
    endDate: dates[6],
    days,
    totals: weekTotals.totals,
    targetKcal,
    allergenConflicts: conflicts,
    hasCalorieTarget: targetKcal != null,
  };
}

interface PlanTotalsEntryLike {
  perServing: NutrientSet;
  servings: number;
  hasNutrition: boolean;
}

/* ------------------------------------------------- editing a planned entry */

/**
 * Change how many servings of the recipe the user plans to eat.
 *
 * The kcal snapshot is refreshed from the reference foods — the plan shows
 * the true cost of the new serving count.
 */
export async function updatePlanEntryServings(
  userId: string,
  entryId: string,
  servings: number,
): Promise<MealPlanResult<PlanEntryDetail>> {
  if (!Number.isFinite(servings) || servings <= 0) {
    return { ok: false, code: "VALIDATION_ERROR", messageFa: "تعداد پرس باید عددی مثبت باشد." };
  }

  const db = getDb();
  const [row] = await db
    .select()
    .from(schema.mealPlanEntries)
    .where(
      and(eq(schema.mealPlanEntries.id, entryId), eq(schema.mealPlanEntries.userId, userId)),
    )
    .limit(1);
  if (!row) {
    return { ok: false, code: "NOT_FOUND", messageFa: "برنامه پیدا نشد." };
  }

  const recipe = row.recipeId ? await getRecipe(row.recipeId) : null;
  const kcalSnapshot = recipe ? recipe.perServing.kcal * servings : null;

  await db
    .update(schema.mealPlanEntries)
    .set({ servings, kcalSnapshot, updatedAt: new Date() })
    .where(eq(schema.mealPlanEntries.id, entryId));

  const perServing = recipe?.perServing ?? { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 };
  return {
    ok: true,
    value: {
      id: entryId,
      plannedDate: row.plannedDate,
      mealType: row.mealType as MealType,
      recipeId: row.recipeId,
      foodItemId: row.foodItemId,
      titleFa: recipe?.titleFa ?? null,
      imageUrl: recipe?.imageUrl ?? null,
      servings,
      kcalSnapshot,
      status: row.status,
      perServing,
      planned: {
        kcal: perServing.kcal * servings,
        proteinG: perServing.proteinG * servings,
        carbsG: perServing.carbsG * servings,
        fatG: perServing.fatG * servings,
        fiberG: perServing.fiberG * servings,
      },
      hasNutrition: recipe ? recipe.total.kcal > 0 : false,
      allergens: recipe?.allergens ?? [],
      totalMinutes: recipe?.totalMinutes ?? null,
      difficulty: recipe?.difficulty ?? null,
    },
  };
}

/**
 * The recipes that can replace a planned one at about the same cost.
 *
 * The candidates never carry one of the user's allergens, so the swap
 * cannot introduce a conflict the user did not already have.
 */
export async function getSwapCandidates(
  userId: string,
  entryId: string,
): Promise<MealPlanResult<{ current: PlanEntryDetail; candidates: SwapCandidate<PlanSwapRecipe>[] }>> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(schema.mealPlanEntries)
    .where(
      and(eq(schema.mealPlanEntries.id, entryId), eq(schema.mealPlanEntries.userId, userId)),
    )
    .limit(1);
  if (!row) {
    return { ok: false, code: "NOT_FOUND", messageFa: "برنامه پیدا نشد." };
  }
  if (!row.recipeId) {
    return { ok: false, code: "VALIDATION_ERROR", messageFa: "این قلم برنامه رسپی ندارد." };
  }

  const current = await getRecipe(row.recipeId);
  if (!current) {
    return { ok: false, code: "NOT_FOUND", messageFa: "رسپی پیدا نشد." };
  }

  const userAllergens = await getUserRecipeAllergens(userId);
  const library = await listRecipes();
  const candidates = findSwapCandidates(
    {
      id: current.id,
      titleFa: current.titleFa,
      perServing: current.perServing,
      allergens: current.allergens,
      dietTags: current.dietTags,
      difficulty: current.difficulty,
      totalMinutes: current.totalMinutes,
    },
    library.map((recipe) => ({
      id: recipe.id,
      titleFa: recipe.titleFa,
      perServing: recipe.perServing,
      allergens: recipe.allergens,
      dietTags: recipe.dietTags,
      difficulty: recipe.difficulty,
      totalMinutes: recipe.totalMinutes,
    })),
    { userAllergens },
  );

  return {
    ok: true,
    value: {
      current: {
        id: row.id,
        plannedDate: row.plannedDate,
        mealType: row.mealType as MealType,
        recipeId: row.recipeId,
        foodItemId: row.foodItemId,
        titleFa: current.titleFa,
        imageUrl: current.imageUrl,
        servings: row.servings,
        kcalSnapshot: row.kcalSnapshot,
        status: row.status,
        perServing: current.perServing,
        planned: {
          kcal: current.perServing.kcal * row.servings,
          proteinG: current.perServing.proteinG * row.servings,
          carbsG: current.perServing.carbsG * row.servings,
          fatG: current.perServing.fatG * row.servings,
          fiberG: current.perServing.fiberG * row.servings,
        },
        hasNutrition: current.total.kcal > 0,
        allergens: current.allergens,
        totalMinutes: current.totalMinutes,
        difficulty: current.difficulty,
      },
      candidates,
    },
  };
}

export interface PlanSwapRecipe {
  id: string;
  titleFa: string;
  perServing: NutrientSet;
  allergens: RecipeAllergen[];
  dietTags: string[];
  difficulty: string | null;
  totalMinutes: number | null;
}

/**
 * Replace a planned recipe with another one of about the same cost.
 *
 * The swap keeps the slot and the day; only the recipe changes. The kcal
 * snapshot is refreshed from the reference foods.
 */
export async function swapPlanEntry(
  userId: string,
  entryId: string,
  newRecipeId: string,
): Promise<MealPlanResult<PlanEntryDetail>> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(schema.mealPlanEntries)
    .where(
      and(eq(schema.mealPlanEntries.id, entryId), eq(schema.mealPlanEntries.userId, userId)),
    )
    .limit(1);
  if (!row) {
    return { ok: false, code: "NOT_FOUND", messageFa: "برنامه پیدا نشد." };
  }

  const next = await getRecipe(newRecipeId);
  if (!next) {
    return { ok: false, code: "NOT_FOUND", messageFa: "رسپی پیدا نشد." };
  }

  // The swap must not quietly give the user an allergen they declared.
  const userAllergens = await getUserRecipeAllergens(userId);
  const conflict = next.allergens.find((a) => userAllergens.includes(a));
  if (conflict) {
    return {
      ok: false,
      code: "ALLERGEN_CONFLICT",
      messageFa: `این رسپی حاوی ${conflict} است و با حساسیت‌های ثبت‌شدهٔ شما ناسازگار است.`,
    };
  }

  const servings = row.servings > 0 ? row.servings : 1;
  const kcalSnapshot = next.perServing.kcal * servings;

  await db
    .update(schema.mealPlanEntries)
    .set({ recipeId: newRecipeId, kcalSnapshot, status: "planned", updatedAt: new Date() })
    .where(eq(schema.mealPlanEntries.id, entryId));

  return {
    ok: true,
    value: {
      id: entryId,
      plannedDate: row.plannedDate,
      mealType: row.mealType as MealType,
      recipeId: newRecipeId,
      foodItemId: row.foodItemId,
      titleFa: next.titleFa,
      imageUrl: next.imageUrl,
      servings,
      kcalSnapshot,
      status: "planned",
      perServing: next.perServing,
      planned: {
        kcal: next.perServing.kcal * servings,
        proteinG: next.perServing.proteinG * servings,
        carbsG: next.perServing.carbsG * servings,
        fatG: next.perServing.fatG * servings,
        fiberG: next.perServing.fiberG * servings,
      },
      hasNutrition: next.total.kcal > 0,
      allergens: next.allergens,
      totalMinutes: next.totalMinutes,
      difficulty: next.difficulty,
    },
  };
}

/* ------------------------------------------------------- the draft builder */

export interface WeekDraftEntryView {
  plannedDate: string;
  mealType: string;
  recipeId: string;
  titleFa: string;
  imageUrl: string | null;
  servings: number;
  /** kcal of the planned entry, from the reference foods. */
  kcal: number;
}

export interface WeekDraftView {
  startDate: string;
  endDate: string;
  entries: WeekDraftEntryView[];
  /** True when the user's goal gives the draft a calorie target to respect. */
  hasCalorieTarget: boolean;
  targetKcal: number | null;
  /** The days the draft could not bring close to the target. */
  offTargetDays: string[];
  /** The days where no recipe at all could be placed. */
  daysWithoutNutrition: string[];
  /** The allergens of the draft that conflict with the user's allergies. */
  allergenConflicts: ReturnType<typeof planAllergenConflicts>;
}

/** The slots a weekly plan fills. */
export const PLAN_SLOTS = ["breakfast", "lunch", "dinner"] as const;

/**
 * Build a DRAFT week from the library.
 *
 * The draft is NOT saved: the user confirms it (spec — a draft is never
 * activated without the user's confirmation). The rules it respects are the
 * user's own: the stored goal kcal as the daily target, the time limit, and
 * the user's declared allergies.
 */
export async function generateWeekDraft(
  userId: string,
  startDate: string,
  options: { maxMinutes?: number | null } = {},
): Promise<WeekDraftView> {
  const start = jalaliWeekStartIso(startDate);
  const dates = jalaliWeekDates(start);
  const targetKcal = await getUserGoalKcal(userId);
  const userAllergens = await getUserRecipeAllergens(userId);
  const library = await listRecipes();

  // The recipes already in the plan are not proposed again.
  const db = getDb();
  const existing = await db
    .select({ recipeId: schema.mealPlanEntries.recipeId })
    .from(schema.mealPlanEntries)
    .where(
      and(
        eq(schema.mealPlanEntries.userId, userId),
        inArray(schema.mealPlanEntries.plannedDate, dates),
      ),
    );
  const usedRecipeIds = existing
    .map((row) => row.recipeId)
    .filter((id): id is string => Boolean(id));

  const draft = buildWeekDraft(
    library.map((recipe) => ({
      id: recipe.id,
      titleFa: recipe.titleFa,
      perServing: recipe.perServing,
      allergens: recipe.allergens,
      dietTags: recipe.dietTags,
      difficulty: recipe.difficulty,
      totalMinutes: recipe.totalMinutes,
    })),
    { dates, slots: PLAN_SLOTS },
    {
      dailyKcal: targetKcal,
      maxMinutes: options.maxMinutes ?? null,
      userAllergens,
      usedRecipeIds,
    },
  );

  const conflicts = planAllergenConflicts(
    draft.entries.map((entry) => ({
      plannedDate: entry.plannedDate,
      recipeId: entry.recipe.id,
      recipeTitleFa: entry.recipe.titleFa,
      allergens: entry.recipe.allergens,
    })),
    userAllergens,
  );

  return {
    startDate: start,
    endDate: dates[6],
    entries: draft.entries.map((entry) => ({
      plannedDate: entry.plannedDate,
      mealType: entry.slot,
      recipeId: entry.recipe.id,
      titleFa: entry.recipe.titleFa,
      imageUrl: null,
      servings: entry.servings,
      kcal: entry.kcal,
    })),
    hasCalorieTarget: targetKcal != null,
    targetKcal,
    offTargetDays: draft.offTargetDays,
    daysWithoutNutrition: draft.daysWithoutNutrition,
    allergenConflicts: conflicts,
  };
}

/**
 * Save a confirmed draft: every entry becomes a plan row.
 *
 * The confirmation is explicit — the user sends the entries they accept.
 */
export async function saveWeekDraft(
  userId: string,
  entries: readonly { plannedDate: string; mealType: string; recipeId: string; servings?: number }[],
): Promise<MealPlanResult<{ saved: number }>> {
  let saved = 0;
  for (const entry of entries) {
    const result = await addRecipeToPlan(userId, {
      plannedDate: entry.plannedDate,
      mealType: entry.mealType,
      recipeId: entry.recipeId,
      servings: entry.servings ?? 1,
    });
    if (result.ok) saved += 1;
  }
  return { ok: true, value: { saved } };
}
