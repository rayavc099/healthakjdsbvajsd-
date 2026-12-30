/**
 * Food search + detail service (P1-T04).
 *
 * Search rules (spec 5.3 / 10.4, task P1-T04):
 * - Persian query with synonym aliases, normalized for نیم‌فاصله / common spelling
 *   (ZWNJ ↔ space, ي/ك, ة, tatweel, diacritics) via faSearchKey().
 * - Ranking: exact normalized name > alias exact > prefix > substring > others.
 * - User's own foods (owner_user_id = user) are searchable too, but they stay
 *   separate from reference foods (spec 14.5) and are labelled as such.
 * - Reference foods are always visible; user-private foods only to their owner.
 *
 * Numbers are NEVER computed here: nutrient values are read per 100 g from
 * food_nutrients and scaled by the health engine (see src/lib/health-engine).
 */
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import { getDb } from "@/data/db";
import {
  foodAliases,
  foodItems,
  foodNutrients,
  foodPortions,
  foodSources,
  userFoodPreferences,
} from "@/data/schema";
import { faSearchKey } from "@/lib/fa";
import type { PortionUnit } from "@/lib/health-engine";

export interface FoodSearchParams {
  query: string;
  category?: string | null;
  limit?: number;
  offset?: number;
  userId?: string | null;
}

export interface FoodSummary {
  id: string;
  nameFa: string;
  nameEn: string | null;
  imageUrl: string | null;
  category: string;
  preparationMethod: string;
  verificationStatus: string;
  kcalPer100g: number;
  proteinPer100g: number;
  carbsPer100g: number;
  fatPer100g: number;
  fiberPer100g: number;
  /** True when the hit came from a synonym/alternate spelling rather than the main name. */
  matchedByAlias: boolean;
  /** The alias that matched, when matchedByAlias is true. */
  matchedAlias: string | null;
  isUserOwned: boolean;
}

export interface FoodDetail {
  id: string;
  nameFa: string;
  nameEn: string | null;
  imageUrl: string | null;
  category: string;
  preparationMethod: string;
  verificationStatus: string;
  /** Nutrition data is always per 100 g (spec 5.3). */
  per100g: {
    kcal: number;
    proteinG: number;
    carbsG: number;
    fatG: number;
    fiberG: number;
    sugarG: number | null;
    saturatedFatG: number | null;
    sodiumMg: number | null;
    potassiumMg: number | null;
    calciumMg: number | null;
    ironMg: number | null;
    vitaminCMg: number | null;
  };
  /** Per-food units (spec 5.4): grams-per-unit differs per food, never global. */
  portions: Array<{
    unit: PortionUnit;
    labelFa: string;
    gramsPerUnit: number | null;
    mlPerUnit: number | null;
    isDefault: boolean;
  }>;
  source: {
    key: string;
    nameFa: string;
    license: string | null;
    homepageUrl: string | null;
    attributionRequired: boolean;
  } | null;
  sourceRef: string | null;
  sourceVersion: string | null;
  aliases: string[];
  isUserOwned: boolean;
  /** The unit this user picked for this food (P1-T04). */
  userPreferredUnit: PortionUnit | null;
}

const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 20;

/** Ranking weights — higher is a better match. */
const SCORE_NAME_EXACT = 100;
const SCORE_ALIAS_EXACT = 90;
const SCORE_NAME_PREFIX = 70;
const SCORE_ALIAS_PREFIX = 60;
const SCORE_NAME_SUBSTRING = 40;
const SCORE_ALIAS_SUBSTRING = 30;

interface Candidate {
  id: string;
  nameFa: string;
  nameEn: string | null;
  imageUrl: string | null;
  category: string;
  preparationMethod: string;
  verificationStatus: string;
  ownerUserId: string | null;
  searchKey: string;
  nameKey: string;
}

interface AliasRow {
  foodItemId: string;
  alias: string;
  searchKey: string;
}

/** Rank a candidate against the query; 0 means "no match". */
export function scoreFoodMatch(
  queryKey: string,
  candidate: Candidate,
  aliases: AliasRow[],
): { score: number; matchedByAlias: boolean; matchedAlias: string | null } {
  if (!queryKey) return { score: 0, matchedByAlias: false, matchedAlias: null };

  if (candidate.nameKey === queryKey) {
    return { score: SCORE_NAME_EXACT, matchedByAlias: false, matchedAlias: null };
  }
  if (candidate.nameKey.startsWith(queryKey)) {
    return { score: SCORE_NAME_PREFIX, matchedByAlias: false, matchedAlias: null };
  }
  if (candidate.nameKey.includes(queryKey)) {
    return { score: SCORE_NAME_SUBSTRING, matchedByAlias: false, matchedAlias: null };
  }

  let best = 0;
  let bestAlias: string | null = null;
  for (const alias of aliases) {
    let aliasScore = 0;
    if (alias.searchKey === queryKey) aliasScore = SCORE_ALIAS_EXACT;
    else if (alias.searchKey.startsWith(queryKey)) aliasScore = SCORE_ALIAS_PREFIX;
    else if (alias.searchKey.includes(queryKey)) aliasScore = SCORE_ALIAS_SUBSTRING;
    if (aliasScore > best) {
      best = aliasScore;
      bestAlias = alias.alias;
    }
  }
  if (best > 0) return { score: best, matchedByAlias: true, matchedAlias: bestAlias };
  return { score: 0, matchedByAlias: false, matchedAlias: null };
}

/**
 * Search foods by Persian/English name and synonyms.
 * Returns the summary rows ranked by relevance.
 */
export async function searchFoods(params: FoodSearchParams): Promise<FoodSummary[]> {
  const db = getDb();
  const queryKey = faSearchKey(params.query ?? "");
  if (!queryKey) return [];

  const limit = Math.min(Math.max(params.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
  const offset = Math.max(params.offset ?? 0, 0);

  // Reference foods are visible to everyone; user foods only to their owner.
  const visibilityFilter = params.userId
    ? or(eq(foodItems.ownerUserId, params.userId), sql`${foodItems.ownerUserId} is null`)
    : sql`${foodItems.ownerUserId} is null`;

  const categoryFilter = params.category ? eq(foodItems.category, params.category) : undefined;

  const candidates = await db
    .select({
      id: foodItems.id,
      nameFa: foodItems.nameFa,
      nameEn: foodItems.nameEn,
      imageUrl: foodItems.imageUrl,
      category: foodItems.category,
      preparationMethod: foodItems.preparationMethod,
      verificationStatus: foodItems.verificationStatus,
      ownerUserId: foodItems.ownerUserId,
      searchKey: foodItems.searchKey,
    })
    .from(foodItems)
    .where(
      and(
        eq(foodItems.isActive, true),
        visibilityFilter,
        categoryFilter,
        or(
          sql`${foodItems.searchKey} like ${`%${queryKey}%`}`,
          sql`lower(${foodItems.nameEn}) like ${`%${queryKey}%`}`,
          sql`exists (select 1 from food_aliases fa where fa.food_item_id = ${foodItems.id} and fa.search_key like ${`%${queryKey}%`})`,
        ),
      ),
    );

  if (candidates.length === 0) return [];

  const ids = candidates.map((c) => c.id);
  const aliasRows = await db
    .select({
      foodItemId: foodAliases.foodItemId,
      alias: foodAliases.alias,
      searchKey: foodAliases.searchKey,
    })
    .from(foodAliases)
    .where(inArray(foodAliases.foodItemId, ids));

  const aliasesByFood = new Map<string, AliasRow[]>();
  for (const row of aliasRows) {
    const list = aliasesByFood.get(row.foodItemId) ?? [];
    list.push(row);
    aliasesByFood.set(row.foodItemId, list);
  }

  const nutrientRows = await db
    .select({
      foodItemId: foodNutrients.foodItemId,
      nutrientKey: foodNutrients.nutrientKey,
      amountPer100g: foodNutrients.amountPer100g,
    })
    .from(foodNutrients)
    .where(inArray(foodNutrients.foodItemId, ids));

  const nutrientsByFood = new Map<string, Map<string, number>>();
  for (const row of nutrientRows) {
    const map = nutrientsByFood.get(row.foodItemId) ?? new Map<string, number>();
    map.set(row.nutrientKey, row.amountPer100g);
    nutrientsByFood.set(row.foodItemId, map);
  }

  const scored = candidates
    .map((candidate) => {
      const match = scoreFoodMatch(queryKey, { ...candidate, nameKey: faSearchKey(candidate.nameFa) }, aliasesByFood.get(candidate.id) ?? []);
      const nutrients = nutrientsByFood.get(candidate.id);
      return {
        candidate,
        match,
        kcal: nutrients?.get("energy_kcal") ?? 0,
        protein: nutrients?.get("protein_g") ?? 0,
        carbs: nutrients?.get("carbs_g") ?? 0,
        fat: nutrients?.get("fat_g") ?? 0,
        fiber: nutrients?.get("fiber_g") ?? 0,
      };
    })
    .filter((row) => row.match.score > 0)
    .sort((a, b) => {
      if (b.match.score !== a.match.score) return b.match.score - a.match.score;
      // Shorter names first when scores tie — «چلو» before «چلو سفید پخت».
      return faSearchKey(a.candidate.nameFa).length - faSearchKey(b.candidate.nameFa).length;
    });

  return scored.slice(offset, offset + limit).map((row) => ({
    id: row.candidate.id,
    nameFa: row.candidate.nameFa,
    nameEn: row.candidate.nameEn,
    imageUrl: row.candidate.imageUrl,
    category: row.candidate.category,
    preparationMethod: row.candidate.preparationMethod,
    verificationStatus: row.candidate.verificationStatus,
    kcalPer100g: row.kcal,
    proteinPer100g: row.protein,
    carbsPer100g: row.carbs,
    fatPer100g: row.fat,
    fiberPer100g: row.fiber,
    matchedByAlias: row.match.matchedByAlias,
    matchedAlias: row.match.matchedAlias,
    isUserOwned: row.candidate.ownerUserId != null,
  }));
}

/** Full detail of one food: nutrients per 100 g, per-food units, source, credibility. */
export async function getFoodDetail(foodId: string, userId?: string | null): Promise<FoodDetail | null> {
  const db = getDb();
  const [item] = await db.select().from(foodItems).where(eq(foodItems.id, foodId)).limit(1);
  if (!item || !item.isActive) return null;
  // A user-private food is visible only to its owner (spec 14.5 separation).
  if (item.ownerUserId != null && item.ownerUserId !== userId) return null;

  const [nutrientRows, portionRows, aliasRows, sourceRows, prefRows] = await Promise.all([
    db
      .select()
      .from(foodNutrients)
      .where(eq(foodNutrients.foodItemId, foodId)),
    db.select().from(foodPortions).where(eq(foodPortions.foodItemId, foodId)),
    db.select().from(foodAliases).where(eq(foodAliases.foodItemId, foodId)),
    item.sourceId
      ? db.select().from(foodSources).where(eq(foodSources.id, item.sourceId)).limit(1)
      : Promise.resolve([]),
    userId
      ? db
          .select()
          .from(userFoodPreferences)
          .where(and(eq(userFoodPreferences.userId, userId), eq(userFoodPreferences.foodItemId, foodId)))
          .limit(1)
      : Promise.resolve([]),
  ]);

  const nutrientMap = new Map(nutrientRows.map((n) => [n.nutrientKey, n.amountPer100g]));
  const num = (key: string): number => nutrientMap.get(key) ?? 0;
  const numOrNull = (key: string): number | null => nutrientMap.get(key) ?? null;
  const [source] = sourceRows;

  return {
    id: item.id,
    nameFa: item.nameFa,
    nameEn: item.nameEn,
    imageUrl: item.imageUrl,
    category: item.category,
    preparationMethod: item.preparationMethod,
    verificationStatus: item.verificationStatus,
    per100g: {
      kcal: num("energy_kcal"),
      proteinG: num("protein_g"),
      carbsG: num("carbs_g"),
      fatG: num("fat_g"),
      fiberG: num("fiber_g"),
      sugarG: numOrNull("sugar_g"),
      saturatedFatG: numOrNull("saturated_fat_g"),
      sodiumMg: numOrNull("sodium_mg"),
      potassiumMg: numOrNull("potassium_mg"),
      calciumMg: numOrNull("calcium_mg"),
      ironMg: numOrNull("iron_mg"),
      vitaminCMg: numOrNull("vitamin_c_mg"),
    },
    portions: portionRows
      .sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
      .map((p) => ({
        unit: p.unit as PortionUnit,
        labelFa: p.labelFa,
        gramsPerUnit: p.gramsPerUnit,
        mlPerUnit: p.mlPerUnit,
        isDefault: p.isDefault,
      })),
    source: source
      ? {
          key: source.key,
          nameFa: source.nameFa,
          license: source.license,
          homepageUrl: source.homepageUrl,
          attributionRequired: source.attributionRequired,
        }
      : null,
    sourceRef: item.sourceRef,
    sourceVersion: item.sourceVersion,
    aliases: aliasRows.map((a) => a.alias).filter((a) => a !== item.nameEn),
    isUserOwned: item.ownerUserId != null,
    userPreferredUnit: (prefRows[0]?.unit as PortionUnit | undefined) ?? null,
  };
}

/**
 * Save the unit the user picked for a food (P1-T04).
 * The unit must exist in that food's own portions (spec 5.4) — otherwise
 * the conversion would use a density that does not belong to this food.
 */
export async function setUserPreferredUnit(
  userId: string,
  foodId: string,
  unit: string,
): Promise<{ ok: true; unit: PortionUnit } | { ok: false; reason: "NOT_FOUND" | "UNIT_NOT_ALLOWED" }> {
  const db = getDb();
  const [item] = await db.select().from(foodItems).where(eq(foodItems.id, foodId)).limit(1);
  if (!item || !item.isActive) return { ok: false, reason: "NOT_FOUND" };

  const portions = await db.select().from(foodPortions).where(eq(foodPortions.foodItemId, foodId));
  const allowed = new Set<string>(portions.map((p) => p.unit));
  allowed.add("g");
  if (!allowed.has(unit)) return { ok: false, reason: "UNIT_NOT_ALLOWED" };

  const now = new Date();
  await db
    .insert(userFoodPreferences)
    .values({
      id: `${userId}__${foodId}`,
      userId,
      foodItemId: foodId,
      unit,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [userFoodPreferences.userId, userFoodPreferences.foodItemId],
      set: { unit, updatedAt: now },
    });
  return { ok: true, unit: unit as PortionUnit };
}

/** Distinct categories that actually have foods — used for the filter chips. */
export async function listFoodCategories(): Promise<Array<{ category: string; count: number }>> {
  const db = getDb();
  const rows = await db
    .select({ category: foodItems.category, count: sql<number>`count(*)` })
    .from(foodItems)
    .where(eq(foodItems.isActive, true))
    .groupBy(foodItems.category)
    .orderBy(asc(foodItems.category));
  return rows.map((r) => ({ category: r.category, count: Number(r.count) }));
}
