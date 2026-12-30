/**
 * P2-T03 — the weekly Jalali meal plan (spec 6.3 / 16.1).
 *
 * A plan is an INTENTION, not a record of what was eaten. The plan says
 * «Saturday lunch will be عدسی»; the real meal lives in `meal_logs` and
 * always wins (spec 6.3). This module owns the rules that must hold for
 * both:
 *
 *   - the Jalali week (Saturday → Friday) and its seven days;
 *   - the calorie and macro totals of a day and of the week, always derived
 *     from the reference foods, never invented;
 *   - the same-calorie swap: a different recipe that costs about the same,
 *     is not one of the user's allergens, and is not the recipe itself;
 *   - the allergy check of a whole plan;
 *   - the deterministic draft builder that arranges a week from the library
 *     under the user's calorie, time and allergy constraints.
 *
 * The numbers here are computed from the same nutrient set the engine uses,
 * so the plan can never disagree with the meals.
 */
import {
  ALLERGENS_FA,
  type NutrientSet,
  type RecipeAllergen,
  type RecipeDietTag,
  type RecipeDifficulty,
} from "./recipe";
import { jalaliToGregorian, gregorianToJalali } from "./jalali";

/* --------------------------------------------------------- the Jalali week */

/**
 * The Iranian week starts on Saturday. The names are the ones the calendar
 * uses, and they are also the meal-slot labels' neighbours in the UI.
 */
export const JALALI_WEEKDAY_FA = [
  "شنبه",
  "یک‌شنبه",
  "دوشنبه",
  "سه‌شنبه",
  "چهارشنبه",
  "پنج‌شنبه",
  "جمعه",
] as const;

export type JalaliWeekday = (typeof JALALI_WEEKDAY_FA)[number];

const DAY_MS = 86_400_000;

/** Saturday = 0 … Friday = 6. */
export function weekdayIndex(isoDate: string): number {
  const day = new Date(`${isoDate}T00:00:00.000Z`).getUTCDay();
  return (day + 1) % 7;
}

export function weekdayNameFa(isoDate: string): JalaliWeekday {
  return JALALI_WEEKDAY_FA[weekdayIndex(isoDate)];
}

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.toISOString().slice(0, 10) === value;
}

/** The ISO date of the Saturday of the week that `isoDate` falls in. */
export function jalaliWeekStartIso(isoDate: string): string {
  if (!isValidIsoDate(isoDate)) throw new RangeError(`invalid date "${isoDate}"`);
  const start = new Date(`${isoDate}T00:00:00.000Z`).getTime() - weekdayIndex(isoDate) * DAY_MS;
  return new Date(start).toISOString().slice(0, 10);
}

/** The seven ISO dates of the week, Saturday first. */
export function jalaliWeekDates(startIso: string): string[] {
  const start = jalaliWeekStartIso(startIso);
  const base = new Date(`${start}T00:00:00.000Z`).getTime();
  return Array.from({ length: 7 }, (_, i) =>
    new Date(base + i * DAY_MS).toISOString().slice(0, 10),
  );
}

export interface JalaliDate {
  jy: number;
  jm: number;
  jd: number;
}

export function isoToJalali(isoDate: string): JalaliDate {
  const [gy, gm, gd] = isoDate.split("-").map(Number);
  return gregorianToJalali(gy, gm, gd);
}

/** «۱۴۰۴/۱۲/۲۷» — the Jalali date, for the plan header. */
export function formatJalaliDate(isoDate: string): string {
  const { jy, jm, jd } = isoToJalali(isoDate);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${jy}/${p(jm)}/${p(jd)}`;
}

/* --------------------------------------------------------------- the totals */

/** The totals of a plan entry — the recipe's nutrition × the servings. */
export interface PlanEntryTotals extends NutrientSet {
  servings: number;
}

export interface PlanTotalsInput {
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
}

/** An entry of the plan, as far as the totals are concerned. */
export interface PlanTotalsEntry {
  /** kcal of ONE serving of the planned recipe. */
  perServing: NutrientSet;
  servings: number;
  /** False when the recipe's nutrition could not be computed from the reference foods. */
  hasNutrition?: boolean;
}

export const EMPTY_TOTALS: PlanTotalsInput = {
  kcal: 0,
  proteinG: 0,
  carbsG: 0,
  fatG: 0,
  fiberG: 0,
};

/**
 * The totals of a set of plan entries.
 *
 * An entry whose nutrition could not be computed contributes nothing, and
 * the result says so — the week never shows a number it cannot back up.
 */
export function planTotals(entries: readonly PlanTotalsEntry[]): {
  totals: PlanTotalsInput;
  plannedEntries: number;
  entriesWithoutNutrition: number;
} {
  const totals = { ...EMPTY_TOTALS };
  let plannedEntries = 0;
  let entriesWithoutNutrition = 0;

  for (const entry of entries) {
    plannedEntries += 1;
    if (entry.hasNutrition === false) {
      entriesWithoutNutrition += 1;
      continue;
    }
    const servings = Number.isFinite(entry.servings) && entry.servings > 0 ? entry.servings : 1;
    totals.kcal += entry.perServing.kcal * servings;
    totals.proteinG += entry.perServing.proteinG * servings;
    totals.carbsG += entry.perServing.carbsG * servings;
    totals.fatG += entry.perServing.fatG * servings;
    totals.fiberG += entry.perServing.fiberG * servings;
  }

  return { totals, plannedEntries, entriesWithoutNutrition };
}

/* --------------------------------------------------------- the same swap */

export interface SwappableRecipe {
  id: string;
  titleFa: string;
  perServing: NutrientSet;
  allergens?: readonly string[];
  dietTags?: readonly string[];
  difficulty?: RecipeDifficulty | null;
  totalMinutes?: number | null;
}

export interface SwapCandidate<T> {
  recipe: T;
  /** perServing.kcal of the candidate − perServing.kcal of the current recipe. */
  kcalDiff: number;
  /** candidate kcal ÷ current kcal (1 = exactly the same). */
  kcalRatio: number;
  /** How many diet tags the two share. */
  sharedDietTags: number;
}

/** The default window for «هم‌کالری»: within 10% of the current recipe. */
export const SWAP_KCAL_RATIO_TOLERANCE = 0.1;

/**
 * The recipes that can replace `current` at about the same cost.
 *
 * A swap must not break the user's diet:
 *   - the candidate's kcal is within the tolerance of the current one;
 *   - the candidate carries none of the user's allergens;
 *   - the candidate is not the current recipe.
 *
 * The order is by how close the kcal is, then by how many diet tags the
 * two share, then by the title, so the list is stable for the user.
 */
export function findSwapCandidates<T extends SwappableRecipe>(
  current: T,
  library: readonly T[],
  options: {
    userAllergens?: readonly string[];
    maxKcalRatio?: number;
    excludeIds?: readonly string[];
  } = {},
): SwapCandidate<T>[] {
  const userAllergens = new Set(options.userAllergens ?? []);
  const tolerance = options.maxKcalRatio ?? SWAP_KCAL_RATIO_TOLERANCE;
  const excluded = new Set([current.id, ...(options.excludeIds ?? [])]);
  const currentKcal = current.perServing.kcal;
  const currentTags = new Set(current.dietTags ?? []);

  const candidates: SwapCandidate<T>[] = [];
  for (const recipe of library) {
    if (excluded.has(recipe.id)) continue;
    if (recipe.perServing.kcal <= 0) continue;

    // A recipe with one of the user's allergens can never be offered as a swap.
    if ((recipe.allergens ?? []).some((a) => userAllergens.has(a))) continue;

    const ratio = currentKcal > 0 ? recipe.perServing.kcal / currentKcal : 0;
    if (ratio <= 0) continue;
    if (Math.abs(ratio - 1) > tolerance) continue;

    const sharedDietTags = (recipe.dietTags ?? []).filter((t) => currentTags.has(t)).length;
    candidates.push({
      recipe,
      kcalDiff: recipe.perServing.kcal - currentKcal,
      kcalRatio: ratio,
      sharedDietTags,
    });
  }

  candidates.sort((a, b) => {
    if (Math.abs(a.kcalDiff) !== Math.abs(b.kcalDiff)) {
      return Math.abs(a.kcalDiff) - Math.abs(b.kcalDiff);
    }
    if (a.sharedDietTags !== b.sharedDietTags) return b.sharedDietTags - a.sharedDietTags;
    return a.recipe.titleFa.localeCompare(b.recipe.titleFa, "fa");
  });
  return candidates;
}

/* ------------------------------------------------------- the allergy check */

export interface PlanAllergenConflict {
  plannedDate: string;
  recipeId: string;
  recipeTitleFa: string;
  allergen: RecipeAllergen;
  allergenFa: string;
}

/**
 * Every allergen conflict in a plan.
 *
 * The recipe's own declared allergens are the source of truth; this only
 * intersects them with the user's declared allergies. A plan that carries a
 * conflict is still shown — hiding it would be a lie — but it is flagged.
 */
export function planAllergenConflicts(
  entries: readonly {
    plannedDate: string;
    recipeId: string;
    recipeTitleFa: string;
    allergens?: readonly string[];
  }[],
  userAllergens: readonly string[],
): PlanAllergenConflict[] {
  const user = new Set(userAllergens);
  const conflicts: PlanAllergenConflict[] = [];
  for (const entry of entries) {
    for (const allergen of entry.allergens ?? []) {
      if (!user.has(allergen)) continue;
      conflicts.push({
        plannedDate: entry.plannedDate,
        recipeId: entry.recipeId,
        recipeTitleFa: entry.recipeTitleFa,
        allergen: allergen as RecipeAllergen,
        allergenFa: ALLERGENS_FA[allergen as RecipeAllergen] ?? allergen,
      });
    }
  }
  return conflicts;
}

/* -------------------------------------------------------- the draft builder */

export interface DraftEntry<T> {
  plannedDate: string;
  slot: string;
  recipe: T;
  servings: number;
  /** kcal of the whole planned entry (per serving × servings). */
  kcal: number;
}

export interface DraftConstraints {
  /** The user's daily energy target. `null` when there is no goal yet. */
  dailyKcal: number | null;
  /** The recipe must not take longer than this (total minutes). */
  maxMinutes?: number | null;
  /** The recipe must carry every one of these diet tags. */
  requiredDietTags?: readonly string[];
  /** The recipe must carry none of the user's allergens. */
  userAllergens?: readonly string[];
  /** How far a meal may sit from its share of the daily target. */
  maxKcalRatio?: number;
  /** Recipes already used in this week — the builder avoids repeating them. */
  usedRecipeIds?: readonly string[];
  /** How many portions of one dish a slot may hold. */
  maxServingsPerSlot?: number;
}

export interface DraftOptions {
  /** The slots to fill, in order. */
  slots: readonly string[];
  /** The seven ISO dates of the week. */
  dates: readonly string[];
}

/** The default share of the daily energy each slot gets. */
export const DEFAULT_SLOT_KCAL_SHARE: Record<string, number> = {
  breakfast: 0.25,
  morning_snack: 0.1,
  lunch: 0.35,
  afternoon_snack: 0.1,
  dinner: 0.3,
  other: 0.2,
};

/**
 * How many portions of one dish a single slot may hold.
 *
 * A «پرس» is ONE PORTION of the dish — the recipe's own serving size, not
 * the whole recipe. A 350 kcal dish with a 700 kcal lunch slot therefore
 * gets two portions, and the plan says so.
 */
export const MAX_SERVINGS_PER_SLOT = 4;

/**
 * Arrange a week from the library, deterministically.
 *
 * The rules, in order:
 *   1. a recipe must fit the time limit, the required diet tags and the
 *      user's allergies;
 *   2. each slot gets its share of the daily energy target — the share is a
 *      guide, not a straitjacket: when no recipe and serving count lands
 *      close enough, the closest one is used and the day is reported as
 *      off-target;
 *   3. the same recipe is not used twice in one week unless the library has
 *      nothing else.
 *
 * The same inputs always give the same draft — the user sees a plan that
 * can be explained, not a lottery.
 */
export function buildWeekDraft<T extends SwappableRecipe>(
  library: readonly T[],
  options: DraftOptions,
  constraints: DraftConstraints,
): { entries: DraftEntry<T>[]; offTargetDays: string[]; daysWithoutNutrition: string[] } {
  const userAllergens = new Set(constraints.userAllergens ?? []);
  const requiredTags = constraints.requiredDietTags ?? [];
  const used = new Set(constraints.usedRecipeIds ?? []);
  const maxRatio = constraints.maxKcalRatio ?? 0.35;
  const maxServings = constraints.maxServingsPerSlot ?? MAX_SERVINGS_PER_SLOT;

  const eligible = library.filter((recipe) => {
    if (recipe.perServing.kcal <= 0) return false;
    if ((recipe.allergens ?? []).some((a) => userAllergens.has(a))) return false;
    if (!requiredTags.every((t) => (recipe.dietTags ?? []).includes(t as RecipeDietTag))) {
      return false;
    }
    if (constraints.maxMinutes != null) {
      const minutes = recipe.totalMinutes;
      if (minutes != null && minutes > constraints.maxMinutes) return false;
    }
    return true;
  });

  const entries: DraftEntry<T>[] = [];
  const offTargetDays: string[] = [];
  const daysWithoutNutrition: string[] = [];
  /** The recipes used in the last two days — a repeat is only a last resort. */
  const recent: Set<string> = new Set();

  for (const date of options.dates) {
    let dayKcal = 0;
    const usedToday: Set<string> = new Set();

    for (const slot of options.slots) {
      const share = DEFAULT_SLOT_KCAL_SHARE[slot] ?? 1 / Math.max(options.slots.length, 1);
      const slotTarget =
        constraints.dailyKcal != null ? constraints.dailyKcal * share : null;

      // Three pools, best first: a recipe not used in this week, then one not
      // used in the last two days, then anything. A recipe is never used twice
      // in the same day while another one is available.
      const pool =
        eligible.filter((r) => !used.has(r.id) && !usedToday.has(r.id)).length > 0
          ? eligible.filter((r) => !used.has(r.id) && !usedToday.has(r.id))
          : eligible.filter((r) => !usedToday.has(r.id)).length > 0
            ? eligible.filter((r) => !usedToday.has(r.id))
            : eligible.filter((r) => !recent.has(r.id)).length > 0
              ? eligible.filter((r) => !recent.has(r.id))
              : eligible;

      const candidates = pool;

      if (candidates.length === 0) {
        daysWithoutNutrition.push(date);
        continue;
      }

      let chosen: T | null = null;
      let chosenServings = 1;

      if (slotTarget != null && slotTarget > 0) {
        // The (recipe, serving count) pair whose energy is closest to the
        // slot's share. Fewer portions wins a tie — a plan of many small
        // portions is easier to follow than one huge dish.
        let bestKcal = Number.POSITIVE_INFINITY;
        for (const recipe of candidates) {
          for (let servings = 1; servings <= maxServings; servings += 1) {
            const total = recipe.perServing.kcal * servings;
            const distance = Math.abs(total - slotTarget);
            if (distance < bestKcal) {
              bestKcal = distance;
              chosen = recipe;
              chosenServings = servings;
            }
          }
        }
      } else {
        // No calorie target (the user has no goal yet): take the recipe that
        // takes the least time, then the first by title — deterministic.
        chosen = candidates.reduce((best, recipe) => {
          const bestMinutes = best.totalMinutes ?? Number.MAX_SAFE_INTEGER;
          const minutes = recipe.totalMinutes ?? Number.MAX_SAFE_INTEGER;
          if (minutes !== bestMinutes) return minutes < bestMinutes ? recipe : best;
          return recipe.titleFa.localeCompare(best.titleFa, "fa") < 0 ? recipe : best;
        });
        chosenServings = 1;
      }

      if (!chosen) {
        daysWithoutNutrition.push(date);
        continue;
      }

      used.add(chosen.id);
      usedToday.add(chosen.id);
      dayKcal += chosen.perServing.kcal * chosenServings;
      entries.push({
        plannedDate: date,
        slot,
        recipe: chosen,
        servings: chosenServings,
        kcal: chosen.perServing.kcal * chosenServings,
      });
    }

    // The recipes of today become the "recent" ones for the next two days.
    for (const id of usedToday) recent.add(id);
    if (entries.length > 0) {
      const daysSoFar = options.dates.indexOf(date);
      if (daysSoFar >= 2) {
        const twoDaysAgo = options.dates[daysSoFar - 2];
        for (const entry of entries.filter((e) => e.plannedDate === twoDaysAgo)) {
          recent.delete(entry.recipe.id);
        }
      }
    }

    if (constraints.dailyKcal != null && constraints.dailyKcal > 0) {
      const drift = Math.abs(dayKcal - constraints.dailyKcal) / constraints.dailyKcal;
      if (drift > maxRatio) offTargetDays.push(date);
    }
  }

  return { entries, offTargetDays, daysWithoutNutrition };
}

/* ------------------------------------------------- the flexibility of a plan */

/**
 * Is the plan slot already covered by a real meal?
 *
 * The plan never blocks the meal log: when the user has eaten the planned
 * dish, the plan entry is simply marked as «done» in the UI. Nothing fails
 * and nothing is duplicated (spec 6.3).
 */
export function slotAlreadyEaten(
  planEntry: { plannedDate: string; slot: string },
  eatenMeals: readonly { loggedDate: string; mealType: string }[],
): boolean {
  return eatenMeals.some(
    (meal) => meal.loggedDate === planEntry.plannedDate && meal.mealType === planEntry.slot,
  );
}
