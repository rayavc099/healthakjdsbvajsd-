/**
 * P2-T05 — the photo-logging service («ثبت با تصویر»).
 *
 * The flow this service backs:
 *
 *   photo → a proposal (components + ranges + questions) → the user corrects
 *   it → the numbers are computed from the reference database → the meal is
 *   logged.
 *
 * Rules that must not be broken:
 * - The proposal is a PROPOSAL. Nothing is logged until the user confirms.
 * - The proposal never carries nutrition. Every number the user finally sees
 *   comes from `food_nutrients` through the normal meal pipeline.
 * - A photo never yields an exact weight, and a photo never reveals a hidden
 *   ingredient — the simulator asks instead of guessing (see `src/lib/photo-analysis.ts`).
 * - The photo is PRIVATE: it belongs to its owner and is purged with the
 *   account.
 * - The daily photo-analysis cap comes from the user's plan (`limits_json`),
 *   never from a constant.
 */
import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { getDb } from "@/data/db";
import * as schema from "@/data/schema";
import {
  buildSimulatorProposal,
  HIDDEN_MAX_GRAMS,
  isHiddenCategory,
  isValidPortions,
  validatePhotoCorrections,
  type PhotoAnalysisProposal,
  type PhotoCorrection,
  type SimulatorIngredient,
} from "@/lib/photo-analysis";
import { faSearchKey, normalizeFaText } from "@/lib/fa";
import { analyzeImage } from "@/server/ai-gateway";
import {
  computeMealNutrition,
  createMeal,
  type MealResult,
  type MealView,
} from "./meal-service";
import { loadRecipes } from "./recipe-service";

export type PhotoResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; messageFa: string; details?: unknown };

/** A dish the user can pick in the "quick selection" step. */
export interface PhotoDishOption {
  id: string;
  titleFa: string;
  /** How many ingredients the dish has — the user can see the work ahead. */
  ingredientCount: number;
  /** The dish's kcal per portion, computed live from the reference DB. */
  kcalPerServing: number | null;
}

/* ------------------------------------------------------- the image itself */

/**
 * Check the bytes of an upload.
 *
 * The declared content type is NOT trusted: the magic bytes are what
 * decide. A file that claims to be a JPEG but is not is refused, because a
 * photo we cannot read is a photo we cannot analyse.
 */
export function sniffPhotoType(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  // WebP: "RIFF" … 4 bytes … "WEBP"
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

/* ------------------------------------------------------- the plan's limit */

/**
 * The daily photo-analysis cap of the user's plan.
 *
 * It comes from the plan's `limits_json` — never from a constant. A plan
 * with `photoAnalysesPerDay: 0` (the free plan) has no photo analysis at
 * all, and the user is told so instead of being silently blocked.
 */
export async function getDailyPhotoLimit(userId: string): Promise<number | null> {
  const db = getDb();
  const [sub] = await db
    .select()
    .from(schema.subscriptions)
    .where(eq(schema.subscriptions.userId, userId))
    .orderBy(desc(schema.subscriptions.currentPeriodEnd))
    .limit(1);
  if (!sub) return null;
  const [plan] = await db
    .select()
    .from(schema.subscriptionPlans)
    .where(eq(schema.subscriptionPlans.id, sub.planId))
    .limit(1);
  if (!plan) return null;
  try {
    const limits = JSON.parse(plan.limitsJson) as { photoAnalysesPerDay?: number };
    return typeof limits.photoAnalysesPerDay === "number" ? limits.photoAnalysesPerDay : null;
  } catch {
    return null;
  }
}

/** How many photo analyses the user has used today. */
async function countTodayAnalyses(userId: string): Promise<number> {
  const db = getDb();
  const since = new Date();
  since.setHours(0, 0, 0, 0);
  const rows = await db
    .select({ id: schema.aiUsageLogs.id })
    .from(schema.aiUsageLogs)
    .where(
      and(
        eq(schema.aiUsageLogs.userId, userId),
        eq(schema.aiUsageLogs.feature, "photo_analysis"),
        gte(schema.aiUsageLogs.createdAt, since),
      ),
    );
  return rows.length;
}

/** Record one photo analysis in the AI usage log (spec 12). */
async function logAnalysis(input: {
  userId: string;
  status: "success" | "blocked_limit" | "error";
  errorCode?: string | null;
}): Promise<void> {
  const db = getDb();
  await db.insert(schema.aiUsageLogs).values({
    id: crypto.randomUUID(),
    userId: input.userId,
    feature: "photo_analysis",
    provider: "simulator",
    model: "deterministic-rules-v1",
    tokensIn: 0,
    tokensOut: 0,
    costMicroUsd: 0,
    latencyMs: null,
    status: input.status,
    errorCode: input.errorCode ?? null,
    requestId: crypto.randomUUID(),
  });
}

/* --------------------------------------------------------- the dish list */

/**
 * The dishes the user can pick — the quick manual selection that stands in
 * for the model until P4.
 *
 * The list comes from the recipe library, so every proposal is built from
 * real ingredients with real reference foods behind them.
 */
export async function listPhotoDishes(userId: string, query?: string): Promise<PhotoDishOption[]> {
  const recipes = await loadRecipes({ status: "published" });
  const trimmed = (query ?? "").trim();
  const needle = trimmed ? faSearchKey(normalizeFaText(trimmed)) : "";

  const options: PhotoDishOption[] = [];
  for (const recipe of recipes) {
    if (needle && !faSearchKey(normalizeFaText(recipe.titleFa)).includes(needle)) continue;
    options.push({
      id: recipe.id,
      titleFa: recipe.titleFa,
      ingredientCount: recipe.ingredients.length,
      kcalPerServing: recipe.perServing?.kcal ?? null,
    });
  }

  // The user's OWN foods are part of the world they eat — they may log a
  // photo of their own dish too.
  const db = getDb();
  const ownFoods = await db
    .select({ id: schema.foodItems.id, nameFa: schema.foodItems.nameFa })
    .from(schema.foodItems)
    .where(eq(schema.foodItems.ownerUserId, userId));
  for (const food of ownFoods) {
    if (needle && !faSearchKey(normalizeFaText(food.nameFa)).includes(needle)) continue;
    options.push({ id: food.id, titleFa: food.nameFa, ingredientCount: 1, kcalPerServing: null });
  }

  return options.slice(0, 40);
}

/* ------------------------------------------------------------- the photo */

/** Store the user's photo. It stays private to them. */
export async function savePhoto(input: {
  userId: string;
  bytes: Uint8Array;
  mimeType: string;
  dishNameFa?: string | null;
  recipeId?: string | null;
}): Promise<PhotoResult<{ photoId: string; byteSize: number; mimeType: string }>> {
  const db = getDb();
  const id = crypto.randomUUID();
  await db.insert(schema.mealPhotos).values({
    id,
    userId: input.userId,
    mealId: null,
    mimeType: input.mimeType,
    byteSize: input.bytes.length,
    content: Buffer.from(input.bytes),
    dishNameFa: input.dishNameFa ?? null,
    recipeId: input.recipeId ?? null,
  });
  return { ok: true, value: { photoId: id, byteSize: input.bytes.length, mimeType: input.mimeType } };
}

/** The photo, for its owner only. */
export async function getPhoto(
  userId: string,
  photoId: string,
): Promise<{ id: string; mimeType: string; byteSize: number; content: Buffer } | null> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(schema.mealPhotos)
    .where(and(eq(schema.mealPhotos.id, photoId), eq(schema.mealPhotos.userId, userId)))
    .limit(1);
  if (!row) return null;
  return {
    id: row.id,
    mimeType: row.mimeType,
    byteSize: row.byteSize,
    content: Buffer.from(row.content),
  };
}

/* ---------------------------------------------------------- the proposal */

/** The dish's ingredients, in the shape the simulator needs. */
async function loadDishIngredients(recipeId: string): Promise<SimulatorIngredient[] | null> {
  const db = getDb();
  const [recipe] = await db
    .select()
    .from(schema.recipes)
    .where(eq(schema.recipes.id, recipeId))
    .limit(1);
  if (!recipe) return null;

  const ingredientRows = await db
    .select()
    .from(schema.recipeIngredients)
    .where(eq(schema.recipeIngredients.recipeId, recipeId))
    .orderBy(schema.recipeIngredients.sortOrder);

  const foodIds = ingredientRows
    .map((row) => row.foodItemId)
    .filter((value): value is string => typeof value === "string" && value.length > 0);
  const foods = foodIds.length
    ? await db
        .select({
          id: schema.foodItems.id,
          nameFa: schema.foodItems.nameFa,
          category: schema.foodItems.category,
        })
        .from(schema.foodItems)
        .where(inArray(schema.foodItems.id, foodIds))
    : [];

  const portionRows = foodIds.length
    ? await db
        .select({
          foodItemId: schema.foodPortions.foodItemId,
          unit: schema.foodPortions.unit,
          labelFa: schema.foodPortions.labelFa,
          gramsPerUnit: schema.foodPortions.gramsPerUnit,
        })
        .from(schema.foodPortions)
        .where(inArray(schema.foodPortions.foodItemId, foodIds))
    : [];

  const foodById = new Map(foods.map((food) => [food.id, food]));
  const portionsByFood = new Map<string, SimulatorIngredient["portions"]>();
  for (const portion of portionRows) {
    const list = portionsByFood.get(portion.foodItemId) ?? [];
    list.push({
      unit: portion.unit,
      labelFa: portion.labelFa,
      gramsPerUnit: portion.gramsPerUnit,
    });
    portionsByFood.set(portion.foodItemId, list);
  }

  const ingredients: SimulatorIngredient[] = [];
  for (const row of ingredientRows) {
    // An ingredient without a reference food cannot be proposed — the
    // proposal may only name foods the database actually knows.
    if (!row.foodItemId) continue;
    const food = foodById.get(row.foodItemId);
    ingredients.push({
      foodItemId: row.foodItemId,
      nameFa: food?.nameFa ?? row.ingredientNameFa,
      amountGrams: row.amountGrams ?? 0,
      recipeServings: recipe.servings,
      category: food?.category ?? null,
      portions: portionsByFood.get(row.foodItemId) ?? [],
    });
  }
  return ingredients;
}

/**
 * The proposal for a photo.
 *
 * Until P4 there is no vision model, so the simulator needs the DISH: the
 * user picks it (quick manual selection) and the simulator proposes that
 * dish's real ingredients with their uncertainty ranges. The photo is
 * validated and stored so the screen can show it and so P4 has a real input
 * to work with.
 */
export async function analyzePhoto(input: {
  userId: string;
  bytes?: Uint8Array | null;
  mimeType?: string | null;
  recipeId?: string | null;
  dishNameFa?: string | null;
  portions?: number | null;
}): Promise<PhotoResult<{ proposal: PhotoAnalysisProposal; photoId: string | null }>> {
  const db = getDb();

  // ---- 1. the plan's cap ---------------------------------------------
  const limit = await getDailyPhotoLimit(input.userId);
  if (limit !== null) {
    const used = await countTodayAnalyses(input.userId);
    if (used >= limit) {
      await logAnalysis({ userId: input.userId, status: "blocked_limit", errorCode: "PHOTO_DAILY_LIMIT" });
      return {
        ok: false,
        code: "PHOTO_DAILY_LIMIT",
        messageFa:
          limit === 0
            ? "تحلیل عکس در پلن شما فعال نیست — می‌توانید غذا را دستی ثبت کنید."
            : `سقف تحلیل عکس پلن شما (${limit} بار در روز) پر شده است — ثبت دستی همیشه باز است.`,
      };
    }
  }

  // ---- 2. the dish ---------------------------------------------------
  // The dish is resolved BEFORE the photo is stored: the photo row carries
  // the recipe as a foreign key, so a dish that does not exist must never
  // reach the database.
  let ingredients: SimulatorIngredient[] = [];
  let dishNameFa = input.dishNameFa?.trim() || null;
  let freeText = false;
  let modelConfidence: number | null = null;
  let modelVersion: string | null = null;
  let resolvedRecipeId: string | null = null;
  // True when the gateway already logged this analysis (vision path) — the
  // gateway writes the usage row itself, so the local log must not repeat
  // it (that would double-count against the plan's daily photo cap).
  let visionLogged = false;

  if (input.recipeId) {
    const loaded = await loadDishIngredients(input.recipeId);
    if (!loaded || loaded.length === 0) {
      await logAnalysis({ userId: input.userId, status: "error", errorCode: "DISH_NOT_FOUND" });
      return {
        ok: false,
        code: "DISH_NOT_FOUND",
        messageFa: "غذای انتخاب‌شده پیدا نشد.",
      };
    }
    ingredients = loaded;
    const [recipe] = await db
      .select({ titleFa: schema.recipes.titleFa })
      .from(schema.recipes)
      .where(eq(schema.recipes.id, input.recipeId))
      .limit(1);
    dishNameFa = dishNameFa ?? recipe?.titleFa ?? null;
  } else if (dishNameFa) {
    // A dish the user typed by hand: we know the NAME, not the composition.
    // The proposal is then only as good as the user's own list — so the
    // confidence stays low and the components are the ones they add.
    freeText = true;
  } else if (input.bytes && input.bytes.length > 0) {
    // ---- P4-T04: no dish picked — ask the gateway's vision model ----
    const sniffed = sniffPhotoType(input.bytes);
    if (!sniffed) {
      await logAnalysis({ userId: input.userId, status: "error", errorCode: "PHOTO_TYPE_NOT_ALLOWED" });
      return {
        ok: false,
        code: "PHOTO_TYPE_NOT_ALLOWED",
        messageFa: "این فایل یک تصویر معتبر نیست (JPEG، PNG یا WebP).",
      };
    }
    const vision = await analyzePhotoVision({
      userId: input.userId,
      bytes: input.bytes,
      mimeType: sniffed,
    });
    visionLogged = true;
    if (!vision.ok) {
      // Safe response: the model did not (or could not) identify the dish.
      // The manual dish selection stays available; nothing is stored yet.
      return { ok: false, code: vision.code, messageFa: vision.messageFa };
    }
    modelConfidence = vision.value.confidence;
    modelVersion = "vision-gateway";
    const found = await findDishByName(input.userId, vision.value.dishNameFa!);
    if (found && "recipeId" in found) {
      const loaded = await loadDishIngredients(found.recipeId);
      if (loaded && loaded.length > 0) {
        ingredients = loaded;
        resolvedRecipeId = found.recipeId;
        const [recipe] = await db
          .select({ titleFa: schema.recipes.titleFa })
          .from(schema.recipes)
          .where(eq(schema.recipes.id, found.recipeId))
          .limit(1);
        dishNameFa = recipe?.titleFa ?? vision.value.dishNameFa;
      } else {
        freeText = true;
        dishNameFa = vision.value.dishNameFa;
      }
    } else if (found && "foodItemId" in found) {
      // The user's own food: we know the name, not the composition.
      freeText = true;
      dishNameFa = vision.value.dishNameFa;
    } else {
      // The model named a dish the library does not know: do NOT guess
      // its components. Ask the user to pick manually.
      await logAnalysis({ userId: input.userId, status: "error", errorCode: "DISH_NOT_IN_LIBRARY" });
      return {
        ok: false,
        code: "DISH_NOT_IN_LIBRARY",
        messageFa: `غذای «${vision.value.dishNameFa}» در کتابخانه یافت نشد. از انتخاب دستی غذا استفاده کنید.`,
      };
    }
  } else {
    await logAnalysis({ userId: input.userId, status: "error", errorCode: "DISH_REQUIRED" });
    return {
      ok: false,
      code: "DISH_REQUIRED",
      messageFa: "برای پیشنهاد اجزا، غذای عکس را انتخاب کنید.",
    };
  }

  // ---- 3. the photo --------------------------------------------------
  let photoId: string | null = null;
  if (input.bytes && input.bytes.length > 0) {
    const sniffed = sniffPhotoType(input.bytes);
    if (!sniffed) {
      await logAnalysis({ userId: input.userId, status: "error", errorCode: "PHOTO_TYPE_NOT_ALLOWED" });
      return {
        ok: false,
        code: "PHOTO_TYPE_NOT_ALLOWED",
        messageFa: "این فایل یک تصویر معتبر نیست (JPEG، PNG یا WebP).",
      };
    }
    const saved = await savePhoto({
      userId: input.userId,
      bytes: input.bytes,
      mimeType: sniffed,
      dishNameFa,
      recipeId: input.recipeId ?? resolvedRecipeId ?? null,
    });
    if (!saved.ok) {
      await logAnalysis({ userId: input.userId, status: "error", errorCode: saved.code });
      return saved;
    }
    photoId = saved.value.photoId;
  }

  const proposal = buildSimulatorProposal({
    dishNameFa,
    ingredients,
    portions: isValidPortions(input.portions) ? input.portions : 1,
    freeText,
    source: modelVersion ? "model" : undefined,
    modelVersion: modelVersion ?? undefined,
    confidence: modelConfidence ?? undefined,
  });

  if (!visionLogged) {
    await logAnalysis({ userId: input.userId, status: "success" });
  }
  return { ok: true, value: { proposal, photoId } };
}

/* ------------------------------------------------- P4-T04: the vision model */

/**
 * What the gateway's vision model is asked to return.
 *
 * The prompt demands strict JSON; the gateway extracts the JSON object from
 * the completion and hands it back as `analysis`. Anything else means the
 * model did not answer in the shape the flow needs.
 */
const VISION_PROMPT =
  "این عکس را تحلیل کن. اگر غذا است، نام دقیق آن را به فارسی بنویس و اطمینان (۰ تا ۱) خود را بفرست. " +
  "پاسخ را فقط در قالب JSON بساز: {\"dishNameFa\": string|null, \"isFood\": boolean, \"confidence\": number}. " +
  "اگر عکس غذا نیست یا تار است، dishNameFa را null و isFood را false بگذار.";

export interface VisionDishResult {
  dishNameFa: string | null;
  isFood: boolean;
  confidence: number;
}

/**
 * Ask the gateway's vision model what the photo shows (P4-T04).
 *
 * This is the REAL model path — it goes through the same gateway as every
 * other AI feature (kill switch, daily cap, provider chain, usage log).
 * The result is only ever a PROPOSAL: nothing is logged from it.
 *
 * The model never decides the components directly. Its answer is only the
 * dish's NAME — the proposal's ingredients always come from the dish's
 * real recipe in the reference database (or from the user's own foods),
 * so every number still traces back to `food_nutrients`.
 */
export async function analyzePhotoVision(input: {
  userId: string;
  bytes: Uint8Array;
  mimeType: string;
}): Promise<PhotoResult<VisionDishResult>> {
  const base64 = Buffer.from(input.bytes).toString("base64");
  const result = await analyzeImage({
    userId: input.userId,
    feature: "photo_analysis",
    imageBase64: base64,
    mimeType: input.mimeType,
    prompt: VISION_PROMPT,
  });

  if (!result.ok) {
    // The gateway refused (kill switch, cap, provider error): surface its
    // safe message; the manual path stays available.
    return {
      ok: false,
      code: result.code ?? "AI_ERROR",
      messageFa: result.messageFa ?? "تحلیل تصویر ممکن نبود. از ثبت دستی استفاده کنید.",
    };
  }

  if (result.simulated) {
    // No real model is configured: the gateway's simulator makes NO claim
    // about the photo. The dish must come from the user's own selection.
    return {
      ok: false,
      code: "VISION_UNAVAILABLE",
      messageFa:
        "در این حالت مالی واقعی تحلیل تصویر فعال نیست. غذای عکس را از لیست دستی انتخاب کنید.",
    };
  }

  if (!result.parsed || !result.analysis || typeof result.analysis !== "object") {
    return {
      ok: false,
      code: "VISION_UNREADABLE",
      messageFa:
        "پاسخ مدل تصویر قابل خواندن نبود. غذای عکس را از لیست دستی انتخاب کنید.",
    };
  }

  const analysis = result.analysis as {
    dishNameFa?: unknown;
    isFood?: unknown;
    confidence?: unknown;
  };
  const isFood = analysis.isFood === true;
  const dishNameFa =
    typeof analysis.dishNameFa === "string" && analysis.dishNameFa.trim().length > 0
      ? analysis.dishNameFa.trim()
      : null;
  const confidence =
    typeof analysis.confidence === "number" &&
    Number.isFinite(analysis.confidence) &&
    analysis.confidence >= 0 &&
    analysis.confidence <= 1
      ? analysis.confidence
      : 0;

  if (!isFood || !dishNameFa) {
    return {
      ok: false,
      code: "PHOTO_NOT_FOOD",
      messageFa:
        "این عکس غذا به نظر نمی‌رسد یا تحلیل نشده است. از ثبت دستی استفاده کنید.",
    };
  }

  return { ok: true, value: { dishNameFa, isFood, confidence } };
}

/**
 * Find the dish the vision model named in the recipe library (or the
 * user's own foods). Returns the recipe id (to load real ingredients) or
 * a user-food id, or null when nothing matches.
 */
async function findDishByName(
  userId: string,
  dishNameFa: string,
): Promise<{ recipeId: string } | { foodItemId: string } | null> {
  const db = getDb();
  const needle = faSearchKey(normalizeFaText(dishNameFa));

  // Published recipes first — their ingredients are real and complete.
  const recipes = await loadRecipes({ status: "published" });
  const recipe = recipes.find(
    (r) => faSearchKey(normalizeFaText(r.titleFa)) === needle,
  );
  if (recipe) return { recipeId: recipe.id };

  // Then the user's own foods — they may photograph their own dish.
  const ownFoods = await db
    .select({ id: schema.foodItems.id, nameFa: schema.foodItems.nameFa })
    .from(schema.foodItems)
    .where(eq(schema.foodItems.ownerUserId, userId))
    .limit(100);
  const ownFood = ownFoods.find(
    (f) => faSearchKey(normalizeFaText(f.nameFa ?? "")) === needle,
  );
  return ownFood ? { foodItemId: ownFood.id } : null;
}

/* ------------------------------------------------------- the final meal */

/**
 * Turn the user's gram amounts into the food's OWN unit.
 *
 * The correction is in grams (that is what the range was in), but a meal
 * line is stored as `quantity` + `unit`, and the server recomputes the
 * grams from the food's own portion table (spec 5.4). So the conversion
 * happens HERE, on the server — the client never sends a quantity in a
 * unit it invented.
 *
 * The food's own unit is used only when the grams land on it EXACTLY (a
 * whole number of cups). Otherwise the line stays in grams: the amount
 * the user confirmed is what gets logged, never a rounded approximation
 * of it. Grams are accepted for every food, so this is always possible.
 */
async function resolveCorrectionUnits(
  userId: string,
  corrections: PhotoCorrection[],
): Promise<Array<{ foodItemId: string; quantity: number; unit: string; amountGrams: number }>> {
  if (corrections.length === 0) return [];

  const db = getDb();
  const foodIds = corrections.map((c) => c.foodItemId);
  const portionRows = await db
    .select({
      foodItemId: schema.foodPortions.foodItemId,
      unit: schema.foodPortions.unit,
      gramsPerUnit: schema.foodPortions.gramsPerUnit,
    })
    .from(schema.foodPortions)
    .where(inArray(schema.foodPortions.foodItemId, foodIds));

  // The food's own units, in the order they are defined — never a global one.
  const ownUnits = new Map<string, Array<{ unit: string; gramsPerUnit: number }>>();
  for (const row of portionRows) {
    if (row.gramsPerUnit == null || row.gramsPerUnit <= 0) continue;
    if (row.unit === "g" || row.unit === "kg") continue;
    const list = ownUnits.get(row.foodItemId) ?? [];
    list.push({ unit: row.unit, gramsPerUnit: row.gramsPerUnit });
    ownUnits.set(row.foodItemId, list);
  }

  const foodRows = await db
    .select({
      id: schema.foodItems.id,
      ownerUserId: schema.foodItems.ownerUserId,
      category: schema.foodItems.category,
    })
    .from(schema.foodItems)
    .where(inArray(schema.foodItems.id, foodIds));
  const visible = new Set(
    foodRows.filter((row) => row.ownerUserId == null || row.ownerUserId === userId).map((r) => r.id),
  );
  // The category tells the server which lines are HIDDEN ingredients — the
  // ones a photo can never show, so their amount is the user's own answer
  // and it stays small.
  const categories = new Map(foodRows.map((row) => [row.id, row.category]));

  const items: Array<{ foodItemId: string; quantity: number; unit: string; amountGrams: number }> = [];
  for (const correction of corrections) {
    // A food the user may not see is dropped rather than guessed at.
    if (!visible.has(correction.foodItemId)) continue;
    const grams = Number(correction.amountGrams);
    if (!Number.isFinite(grams) || grams <= 0) continue;

    // A hidden ingredient (oil, sauce) is the user's own answer, and a
    // plate of oil is not a kilogram. The cap is the same one the question
    // was asked with: zero to fifteen grams for one portion.
    if (isHiddenCategory(categories.get(correction.foodItemId))) {
      if (grams > HIDDEN_MAX_GRAMS * 5) continue;
    }

    // The first unit of the food that the grams fit into exactly: the
    // quantity, rounded to two decimals, must give the grams back to
    // within half a hundredth of a gram. A unit that would drift (a «قاشق»
    // of ۱۳٫۵ گرم rounds to ۰٫۷۴ → ۹٫۹۹ گرم) is not used at all.
    let chosen: { unit: string; quantity: number; gramsPerUnit: number } | null = null;
    for (const candidate of ownUnits.get(correction.foodItemId) ?? []) {
      const quantity = Math.round((grams / candidate.gramsPerUnit) * 100) / 100;
      if (quantity <= 0) continue;
      if (Math.abs(quantity * candidate.gramsPerUnit - grams) > 0.005 + 1e-9) continue;
      chosen = { unit: candidate.unit, quantity, gramsPerUnit: candidate.gramsPerUnit };
      break;
    }

    if (chosen) {
      items.push({
        foodItemId: correction.foodItemId,
        quantity: chosen.quantity,
        unit: chosen.unit,
        amountGrams: chosen.quantity * chosen.gramsPerUnit,
      });
      continue;
    }
    // Grams are the fallback: the amount the user confirmed, exactly.
    items.push({ foodItemId: correction.foodItemId, quantity: grams, unit: "g", amountGrams: grams });
  }
  return items;
}

/** The computed preview of a photo meal — the numbers come from the DB. */
export interface PhotoMealPreview {
  items: Array<{
    foodItemId: string | null;
    nameFa: string;
    amountGrams: number;
    unit: string;
    quantity: number;
    kcal: number;
    proteinG: number;
    carbsG: number;
    fatG: number;
    fiberG: number;
  }>;
  totals: { kcal: number; proteinG: number; carbsG: number; fatG: number; fiberG: number };
}

/**
 * Compute what the corrected components come to.
 *
 * The nutrition is computed by the SAME pipeline the manual meal uses, from
 * `food_nutrients` — the client never sends a number and the proposal never
 * carries one.
 */
export async function previewPhotoMeal(
  userId: string,
  corrections: {
    mealType?: string;
    loggedAt?: string;
    notes?: string | null;
    items?: PhotoCorrection[];
  },
): Promise<PhotoResult<PhotoMealPreview>> {
  const validation = validatePhotoCorrections(corrections);
  if (!validation.valid) {
    return {
      ok: false,
      code: "VALIDATION_ERROR",
      messageFa: "اطلاعات ثبت معتبر نیست.",
      details: validation.issues,
    };
  }

  // The user's grams become the food's OWN unit here, on the server.
  const items = await resolveCorrectionUnits(userId, corrections.items ?? []);
  if (items.length === 0) {
    return {
      ok: false,
      code: "VALIDATION_ERROR",
      messageFa: "هیچ قلم معتبری برای ثبت وجود ندارد.",
    };
  }

  // Reuse the meal pipeline: build a meal-shaped payload and ask it for the
  // numbers. `computeMealNutrition` is the side-effect-free half of that
  // pipeline — NOTHING is stored here. The meal only exists after the
  // user confirms, in `commitPhotoMeal`.
  const draft = await computeMealNutrition(userId, {
    mealType: corrections.mealType,
    loggedAt: corrections.loggedAt,
    source: "photo",
    notes: corrections.notes ?? null,
    items: items.map((item) => ({
      foodItemId: item.foodItemId,
      quantity: item.quantity,
      unit: item.unit,
      amountGrams: item.amountGrams,
    })),
  });

  if (!draft.ok) {
    return { ok: false, code: draft.code, messageFa: draft.messageFa, details: draft.details };
  }

  return {
    ok: true,
    value: {
      items: draft.value.items.map((item) => ({
        foodItemId: item.foodItemId,
        nameFa: item.nameFa,
        amountGrams: item.amountGrams,
        unit: item.unit,
        quantity: item.quantity,
        kcal: item.kcal,
        proteinG: item.proteinG,
        carbsG: item.carbsG,
        fatG: item.fatG,
        fiberG: item.fiberG,
      })),
      totals: draft.value.totals,
    },
  };
}

/**
 * Log the meal the user confirmed from the photo.
 *
 * The photo is attached to the meal, so the user can see what they logged
 * later. The nutrition is the snapshot the meal pipeline computes.
 */
export async function commitPhotoMeal(
  userId: string,
  input: {
    photoId?: string | null;
    mealType?: string;
    loggedAt?: string;
    notes?: string | null;
    items?: PhotoCorrection[];
  },
): Promise<MealResult<MealView>> {
  const validation = validatePhotoCorrections(input);
  if (!validation.valid) {
    return {
      ok: false,
      code: "VALIDATION_ERROR",
      messageFa: "اطلاعات ثبت معتبر نیست.",
      details: validation.issues,
    };
  }

  // The user's grams become the food's OWN unit here, on the server.
  const items = await resolveCorrectionUnits(userId, input.items ?? []);
  if (items.length === 0) {
    return {
      ok: false,
      code: "VALIDATION_ERROR",
      messageFa: "هیچ قلم معتبری برای ثبت وجود ندارد.",
    };
  }

  const created = await createMeal(userId, {
    mealType: input.mealType,
    loggedAt: input.loggedAt,
    source: "photo",
    notes: input.notes ?? null,
    items: items.map((item) => ({
      foodItemId: item.foodItemId,
      quantity: item.quantity,
      unit: item.unit,
      amountGrams: item.amountGrams,
    })),
  });

  if (!created.ok) return created;

  // Attach the photo to the meal it belongs to.
  if (input.photoId) {
    const db = getDb();
    await db
      .update(schema.mealPhotos)
      .set({ mealId: created.value.id })
      .where(
        and(
          eq(schema.mealPhotos.id, input.photoId),
          eq(schema.mealPhotos.userId, userId),
        ),
      );
  }

  return created;
}

/** The photo analyses of the user — for the settings screen and the tests. */
export async function listPhotoAnalyses(userId: string): Promise<
  Array<{ id: string; status: string; createdAt: Date }>
> {
  const db = getDb();
  return db
    .select({
      id: schema.aiUsageLogs.id,
      status: schema.aiUsageLogs.status,
      createdAt: schema.aiUsageLogs.createdAt,
    })
    .from(schema.aiUsageLogs)
    .where(
      and(
        eq(schema.aiUsageLogs.userId, userId),
        eq(schema.aiUsageLogs.feature, "photo_analysis"),
      ),
    )
    .orderBy(desc(schema.aiUsageLogs.createdAt));
}
