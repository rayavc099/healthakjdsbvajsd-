/**
 * P2-T04 — the smart shopping list (spec 6.4).
 *
 * The list is built from the week's plan: every recipe the user plans to
 * cook contributes its ingredients, the same food appearing in five
 * recipes becomes ONE line with the grams added up, and what the user says
 * they already have at home is subtracted.
 *
 * The rules this module owns:
 *
 *   - merging: the same food in several recipes is one line, and the grams
 *     add up — the user buys lentils once, not once per recipe;
 *   - categorizing: every line lands in the category of its food, in the
 *     order a shop is actually walked;
 *   - the declared pantry: what the user has is subtracted, and the line
 *     says how much is still missing;
 *   - the check-off: a tick marks the line as bought.
 *
 * Nothing here invents an amount: the grams come from the plan's recipes,
 * which come from the reference foods.
 */

/** The categories a shopping list is grouped by, in shopping order. */
export const SHOPPING_CATEGORIES = [
  "vegetable",
  "fruit",
  "meat",
  "fish",
  "dairy",
  "legume",
  "grain",
  "nut",
  "oil",
  "drink",
  "prepared",
  "iranian",
  "packaged",
  "supplement",
  "other",
] as const;

export type ShoppingCategory = (typeof SHOPPING_CATEGORIES)[number];

/** The Persian name of each category, as a shopper would say it. */
export const SHOPPING_CATEGORY_FA: Record<ShoppingCategory, string> = {
  vegetable: "سبزیجات",
  fruit: "میوه",
  meat: "گوشت",
  fish: "ماهی و میگو",
  dairy: "لبنیات",
  legume: "حبوبات",
  grain: "غلات و نان",
  nut: "مغزها و خشکبار",
  oil: "روغن و چربی",
  drink: "نوشیدنی",
  prepared: "فرآورده‌شده",
  iranian: "غذای ایرانی",
  packaged: "بسته‌بندی",
  supplement: "مکمل",
  other: "سایر",
};

/**
 * The order the categories are shown in — roughly the way a shop is walked,
 * so the list can be followed from one end to the other.
 */
export const SHOPPING_CATEGORY_ORDER: readonly ShoppingCategory[] = [
  "vegetable",
  "fruit",
  "meat",
  "fish",
  "dairy",
  "legume",
  "grain",
  "nut",
  "oil",
  "prepared",
  "iranian",
  "drink",
  "packaged",
  "supplement",
  "other",
];

/** The category of a food, mapped onto the shopping list's vocabulary. */
export function toShoppingCategory(category: string | null | undefined): ShoppingCategory {
  if (!category) return "other";
  const value = category.trim().toLowerCase();
  if ((SHOPPING_CATEGORIES as readonly string[]).includes(value)) {
    return value as ShoppingCategory;
  }
  // The food database knows a few names the shopping list does not.
  switch (value) {
    case "seafood":
      return "fish";
    case "eggs":
      return "dairy";
    case "beverage":
      return "drink";
    case "restaurant":
      return "prepared";
    default:
      return "other";
  }
}

/* --------------------------------------------------------------- merging */

export interface ShoppingIngredientInput {
  foodItemId: string;
  nameFa: string;
  /** The grams this recipe needs (already scaled to the planned servings). */
  amountGrams: number;
  category?: string | null;
  /** The recipe this ingredient came from, when it is known. */
  recipeId?: string | null;
}

export interface ShoppingLine {
  foodItemId: string;
  nameFa: string;
  category: ShoppingCategory;
  /** The total grams the week's plan needs. */
  requiredGrams: number;
  /** The grams the user says they have at home. */
  pantryGrams: number;
  /** requiredGrams − pantryGrams, never below zero. */
  toBuyGrams: number;
  /** True when the pantry already covers what the plan needs. */
  coveredByPantry: boolean;
  /** The recipes of the week that use this food. */
  usedInRecipeIds: string[];
  /** True when the user ticked this line off. */
  checked: boolean;
}

/**
 * Merge the plan's ingredients into one line per food.
 *
 * The same food in five recipes is ONE line with the grams added up, and the
 * user's declared pantry is subtracted. A food the user has enough of stays
 * in the list but is marked as covered — hiding it would make the list
 * look incomplete.
 */
export function buildShoppingLines(
  ingredients: readonly ShoppingIngredientInput[],
  options: {
    /** The foods the user says they have at home, in grams. */
    pantry?: ReadonlyMap<string, number> | Readonly<Record<string, number>>;
    /** The foods the user has ticked off. */
    checked?: ReadonlySet<string> | readonly string[];
  } = {},
): ShoppingLine[] {
  const pantry = toMap(options.pantry);
  const checked = toSet(options.checked);

  const merged = new Map<string, ShoppingLine>();
  for (const ingredient of ingredients) {
    if (!ingredient.foodItemId) continue;
    if (!Number.isFinite(ingredient.amountGrams) || ingredient.amountGrams <= 0) continue;

    const existing = merged.get(ingredient.foodItemId);
    if (existing) {
      existing.requiredGrams += ingredient.amountGrams;
      if (
        ingredient.recipeId &&
        !existing.usedInRecipeIds.includes(ingredient.recipeId)
      ) {
        existing.usedInRecipeIds.push(ingredient.recipeId);
      }
      continue;
    }

    merged.set(ingredient.foodItemId, {
      foodItemId: ingredient.foodItemId,
      nameFa: ingredient.nameFa,
      category: toShoppingCategory(ingredient.category),
      requiredGrams: ingredient.amountGrams,
      pantryGrams: 0,
      toBuyGrams: 0,
      coveredByPantry: false,
      usedInRecipeIds: ingredient.recipeId ? [ingredient.recipeId] : [],
      checked: checked.has(ingredient.foodItemId),
    });
  }

  for (const line of merged.values()) {
    const pantryGrams = pantry.get(line.foodItemId) ?? 0;
    line.pantryGrams = pantryGrams;
    line.toBuyGrams = Math.max(0, line.requiredGrams - pantryGrams);
    line.coveredByPantry = line.toBuyGrams <= 0;
  }

  return [...merged.values()].sort((a, b) => {
    const orderA = SHOPPING_CATEGORY_ORDER.indexOf(a.category);
    const orderB = SHOPPING_CATEGORY_ORDER.indexOf(b.category);
    if (orderA !== orderB) return orderA - orderB;
    return a.nameFa.localeCompare(b.nameFa, "fa");
  });
}

export interface ShoppingCategoryGroup {
  category: ShoppingCategory;
  categoryFa: string;
  lines: ShoppingLine[];
  /** The grams still to buy in this category (ticked lines excluded). */
  toBuyGrams: number;
  /** How many lines are still to buy. */
  toBuyCount: number;
  /** How many lines the user has ticked off. */
  checkedCount: number;
}

/**
 * Group the lines by category, in shopping order.
 *
 * A category whose lines are ALL ticked off (or all covered by the pantry)
 * is still shown — an empty section tells the user the category is done.
 */
export function groupByCategory(lines: readonly ShoppingLine[]): ShoppingCategoryGroup[] {
  const groups = new Map<ShoppingCategory, ShoppingLine[]>();
  for (const line of lines) {
    const list = groups.get(line.category) ?? [];
    list.push(line);
    groups.set(line.category, list);
  }

  return [...groups.entries()]
    .sort((a, b) => {
      const orderA = SHOPPING_CATEGORY_ORDER.indexOf(a[0]);
      const orderB = SHOPPING_CATEGORY_ORDER.indexOf(b[0]);
      return orderA - orderB;
    })
    .map(([category, categoryLines]) => ({
      category,
      categoryFa: SHOPPING_CATEGORY_FA[category],
      lines: categoryLines,
      toBuyGrams: categoryLines
        .filter((l) => !l.checked)
        .reduce((sum, l) => sum + l.toBuyGrams, 0),
      toBuyCount: categoryLines.filter((l) => !l.checked && l.toBuyGrams > 0).length,
      checkedCount: categoryLines.filter((l) => l.checked).length,
    }));
}

/* ----------------------------------------------------------- the summary */

export interface ShoppingListSummary {
  /** How many lines the plan needs. */
  totalLines: number;
  /** How many lines are still to buy. */
  toBuyCount: number;
  /** How many lines the user has ticked off. */
  checkedCount: number;
  /** How many lines the pantry already covers. */
  coveredByPantryCount: number;
  /** The grams still to buy, over all the lines. */
  toBuyGrams: number;
  /** How many categories the list has. */
  categoryCount: number;
}

/** The numbers a shopper wants at a glance. */
export function summarizeShoppingList(
  lines: readonly ShoppingLine[],
): ShoppingListSummary {
  return {
    totalLines: lines.length,
    toBuyCount: lines.filter((l) => !l.checked && l.toBuyGrams > 0).length,
    checkedCount: lines.filter((l) => l.checked).length,
    coveredByPantryCount: lines.filter((l) => l.coveredByPantry).length,
    // A ticked line has been bought already, so it is not "still to buy".
    toBuyGrams: lines
      .filter((l) => !l.checked)
      .reduce((sum, l) => sum + l.toBuyGrams, 0),
    categoryCount: new Set(lines.map((l) => l.category)).size,
  };
}

/* -------------------------------------------------------------- helpers */

function toMap(
  source: ReadonlyMap<string, number> | Readonly<Record<string, number>> | undefined,
): Map<string, number> {
  if (!source) return new Map();
  if (source instanceof Map) return new Map(source);
  return new Map(Object.entries(source));
}

function toSet(source: ReadonlySet<string> | readonly string[] | undefined): Set<string> {
  if (!source) return new Set();
  if (source instanceof Set) return new Set(source);
  return new Set(source);
}

/**
 * How the grams are shown.
 *
 * A shopping list is read at the shop: under a kilogram the number is in
 * grams, above it in kilograms with one decimal — the way a scale in a
 * Persian shop reads.
 */
export function formatShoppingAmount(grams: number): string {
  if (!Number.isFinite(grams) || grams <= 0) return "۰ گرم";
  if (grams < 1000) return `${Math.round(grams).toLocaleString("fa-IR")} گرم`;
  const kg = grams / 1000;
  const rounded = Math.round(kg * 10) / 10;
  return `${rounded.toLocaleString("fa-IR", { maximumFractionDigits: 1 })} کیلوگرم`;
}
