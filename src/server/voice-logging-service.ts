/**
 * P2-T07 — the voice-logging service («ثبت صوتی»).
 *
 * The flow this service backs:
 *
 *   voice (or typed text) → a proposal (components + ranges + questions)
 *   → the user corrects it → the numbers come from the reference database
 *   → the meal is logged with `source: "voice"`.
 *
 * Rules that must not be broken:
 * - The proposal is a PROPOSAL. Nothing is logged until the user confirms.
 * - The proposal never carries nutrition. Every number the user finally
 *   sees comes from `food_nutrients` through the normal meal pipeline.
 * - A voice never yields an exact weight, and a voice never reveals a
 *   hidden ingredient — the simulator asks instead of guessing.
 * - The recording is PRIVATE: it belongs to its owner and is purged with
 *   the account.
 * - The daily voice-parse cap comes from the user's plan (`limits_json`),
 *   never from a constant.
 *
 * Until P4 there is no speech-to-text service behind this, so the parser
 * is a DETERMINISTIC SIMULATOR: the app transcribes what was said (or the
 * user types it) and `src/lib/voice-logging.ts` reads the Persian sentence.
 */

import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { getDb } from "@/data/db";
import * as schema from "@/data/schema";
import {
  buildVoiceProposal,
  buildVoiceVocabulary,
  findFoodMatches,
  HIDDEN_MAX_GRAMS,
  isValidPortions,
  round,
  spokenAmountRange,
  type VoiceComponent,
  type VoiceFoodEntry,
  type VoicePortion,
  type VoiceProposal,
  type VoiceQuestion,
} from "@/lib/voice-logging";
import { faSearchKey, normalizeFaText } from "@/lib/fa";
import { isHiddenCategory } from "@/lib/food-category";
import {
  computeMealNutrition,
  createMeal,
  type MealResult,
  type MealView,
} from "./meal-service";
import { isMealType } from "@/lib/meal";

export type VoiceResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; messageFa: string; details?: unknown };

/** A dish/food the user can pick — the quick manual selection for voice. */
export interface VoiceFoodOption {
  id: string;
  titleFa: string;
  /** The food's own units for editing amounts. */
  units: Array<{ unit: string; labelFa: string; gramsPerUnit: number | null }>;
}

/* ------------------------------------------------------- the recording itself */

/** Store the user's voice recording. It stays private to them. */
export async function saveRecording(input: {
  userId: string;
  bytes: Uint8Array;
  mimeType: string;
  transcript: string | null;
}): Promise<VoiceResult<{ recordingId: string; byteSize: number; mimeType: string }>> {
  const db = getDb();
  const id = crypto.randomUUID();
  await db.insert(schema.voiceRecordings).values({
    id,
    userId: input.userId,
    mealId: null,
    mimeType: input.mimeType,
    byteSize: input.bytes.length,
    content: Buffer.from(input.bytes),
    transcript: input.transcript ?? null,
  });
  return { ok: true, value: { recordingId: id, byteSize: input.bytes.length, mimeType: input.mimeType } };
}

/** The recording, for its owner only. */
export async function getRecording(
  userId: string,
  recordingId: string,
): Promise<{ id: string; mimeType: string; byteSize: number; content: Buffer; transcript: string | null } | null> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(schema.voiceRecordings)
    .where(and(eq(schema.voiceRecordings.id, recordingId), eq(schema.voiceRecordings.userId, userId)))
    .limit(1);
  if (!row) return null;
  return {
    id: row.id,
    mimeType: row.mimeType,
    byteSize: row.byteSize,
    content: Buffer.from(row.content),
    transcript: row.transcript,
  };
}

/* ------------------------------------------------------- the plan's limit */

/** The daily voice-parse cap of the user's plan. */
export async function getDailyVoiceLimit(userId: string): Promise<number | null> {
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
    const limits = JSON.parse(plan.limitsJson) as { voiceParsesPerDay?: number };
    return typeof limits.voiceParsesPerDay === "number" ? limits.voiceParsesPerDay : null;
  } catch {
    return null;
  }
}

/** How many voice parses the user has used today. */
async function countTodayParses(userId: string): Promise<number> {
  const db = getDb();
  const since = new Date();
  since.setHours(0, 0, 0, 0);
  const rows = await db
    .select({ id: schema.aiUsageLogs.id })
    .from(schema.aiUsageLogs)
    .where(
      and(
        eq(schema.aiUsageLogs.userId, userId),
        eq(schema.aiUsageLogs.feature, "voice_parse"),
        gte(schema.aiUsageLogs.createdAt, since),
      ),
    );
  return rows.length;
}

/** Record one voice parse in the AI usage log (spec 12). */
async function logParse(input: {
  userId: string;
  status: "success" | "blocked_limit" | "error";
  errorCode?: string | null;
}): Promise<void> {
  const db = getDb();
  await db.insert(schema.aiUsageLogs).values({
    id: crypto.randomUUID(),
    userId: input.userId,
    feature: "voice_parse",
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

/* ------------------------------------------------------- the food list */

/**
 * The foods the user can pick from — the quick manual selection that stands
 * in for the model until P4. Reference foods are visible to everyone; the
 * user's own foods are part of their world too.
 */
export async function listVoiceFoods(userId: string, query?: string): Promise<VoiceFoodOption[]> {
  const db = getDb();
  const trimmed = (query ?? "").trim();
  const needle = trimmed ? faSearchKey(normalizeFaText(trimmed)) : "";

  const allFoods = await db
    .select({
      id: schema.foodItems.id,
      nameFa: schema.foodItems.nameFa,
      category: schema.foodItems.category,
      ownerUserId: schema.foodItems.ownerUserId,
    })
    .from(schema.foodItems)
    .where(eq(schema.foodItems.isActive, true)) as Array<{
      id: string;
      nameFa: string;
      category: string | null;
      ownerUserId: string | null;
    }>;

  const portionRows = await db
    .select({
      foodItemId: schema.foodPortions.foodItemId,
      unit: schema.foodPortions.unit,
      labelFa: schema.foodPortions.labelFa,
      gramsPerUnit: schema.foodPortions.gramsPerUnit,
    })
    .from(schema.foodPortions);

  const portionsByFood = new Map<string, Array<{ unit: string; labelFa: string; gramsPerUnit: number | null }>>();
  for (const row of portionRows) {
    const list = portionsByFood.get(row.foodItemId) ?? [];
    list.push({ unit: row.unit, labelFa: row.labelFa, gramsPerUnit: row.gramsPerUnit });
    portionsByFood.set(row.foodItemId, list);
  }

  const options: VoiceFoodOption[] = [];
  for (const food of allFoods) {
    const visible = food.ownerUserId == null || food.ownerUserId === userId;
    if (!visible) continue;
    if (needle && !faSearchKey(normalizeFaText(food.nameFa)).includes(needle)) continue;
    options.push({
      id: food.id,
      titleFa: food.nameFa,
      units: portionsByFood.get(food.id) ?? [],
    });
  }

  return options.slice(0, 40);
}

/* ------------------------------------------------------------- the proposal */

/**
 * Build the proposal for a voice recording.
 *
 * The simulator needs the TRANSCRIPT: what was said (or typed). It resolves
 * spoken food names against the database's own names and aliases, turns
 * spoken amounts into grams from the food's own portions, and asks about
 * anything it cannot be sure of — hidden ingredients without amounts,
 * unresolved words, ambiguous terms.
 */
export async function analyzeVoice(input: {
  userId: string;
  transcript: string;
  mealTypeHint?: string | null;
  portions?: number | null;
}): Promise<VoiceResult<{ proposal: VoiceProposal; recordingId: string | null }>> {
  const db = getDb();

  // ---- 1. the plan's cap ---------------------------------------------
  const limit = await getDailyVoiceLimit(input.userId);
  if (limit !== null) {
    const used = await countTodayParses(input.userId);
    if (used >= limit) {
      await logParse({ userId: input.userId, status: "blocked_limit", errorCode: "VOICE_DAILY_LIMIT" });
      return {
        ok: false,
        code: "VOICE_DAILY_LIMIT",
        messageFa:
          limit === 0
            ? "ثبت صوتی در پلن شما فعال نیست — می‌توانید غذا را دستی ثبت کنید."
            : `سقف ثبت صوتی پلن شما (${limit} بار در روز) پر شده است — ثبت دستی همیشه باز است.`,
      };
    }
  }

  // ---- 2. resolve every active food for the vocabulary ----------------
  // Reference foods are visible to everyone; user-private foods only to their owner.
  const foods = await db
    .select({
      id: schema.foodItems.id,
      nameFa: schema.foodItems.nameFa,
      category: schema.foodItems.category,
      ownerUserId: schema.foodItems.ownerUserId,
    })
    .from(schema.foodItems)
    .where(eq(schema.foodItems.isActive, true)) as Array<{
      id: string;
      nameFa: string;
      category: string | null;
      ownerUserId: string | null;
    }>;

  const aliasRows = await db
    .select({
      foodItemId: schema.foodAliases.foodItemId,
      normalizedAlias: schema.foodAliases.normalizedAlias,
    })
    .from(schema.foodAliases);

  const portionRows = await db
    .select({
      foodItemId: schema.foodPortions.foodItemId,
      unit: schema.foodPortions.unit,
      labelFa: schema.foodPortions.labelFa,
      gramsPerUnit: schema.foodPortions.gramsPerUnit,
      isDefault: schema.foodPortions.isDefault,
    })
    .from(schema.foodPortions);

  const portionsByFood = new Map<string, VoicePortion[]>();
  for (const row of portionRows) {
    const list = portionsByFood.get(row.foodItemId) ?? [];
    list.push({ unit: row.unit, gramsPerUnit: row.gramsPerUnit, isDefault: Boolean(row.isDefault) });
    portionsByFood.set(row.foodItemId, list);
  }

  const entries: VoiceFoodEntry[] = [];
  for (const food of foods as Array<{ id: string; nameFa: string; category: string | null; ownerUserId: string | null }>) {
    const visible = food.ownerUserId == null || food.ownerUserId === input.userId;
    if (!visible) continue;
    const aliases = aliasRows
      .filter((a) => a.foodItemId === food.id)
      .map((a) => a.normalizedAlias);
    entries.push({
      foodId: food.id,
      name: food.nameFa,
      category: food.category ?? null,
      aliases,
      confidence: 0.85,
    });
  }

  const { lookup, ambiguous } = buildVoiceVocabulary(entries);

  // ---- 3. find matches -----------------------------------------------
  const { matches, unresolved, ambiguousTerms } = findFoodMatches(
    input.transcript,
    lookup,
    ambiguous,
  );

  // Build facts: each matched food with its stated amount.
  const facts = matches.map((m) => ({
    entry: m.food,
    portions: portionsByFood.get(m.food.foodId) ?? [],
    amount: m.amount,
    raw: [m.matchedText, m.trailing].filter(Boolean),
  }));

  const proposal = buildVoiceProposal({
    transcript: input.transcript,
    facts: facts as Array<{
      entry: VoiceFoodEntry;
      portions: VoicePortion[];
      amount: { value: number; unit: string | null; raw: string } | null;
      raw: string[];
    }>,
    unresolved,
    ambiguousTerms,
  });

  await logParse({ userId: input.userId, status: "success" });
  return { ok: true, value: { proposal, recordingId: null } };
}

/* ------------------------------------------------------- the final meal */

/**
 * Turn the user's gram amounts into the food's OWN unit — mirroring
 * resolveCorrectionUnits in photo-analysis-service.
 */
async function resolveCorrectionUnits(
  userId: string,
  corrections: VoiceCorrection[],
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
  const categories = new Map(foodRows.map((row) => [row.id, row.category]));

  const items: Array<{ foodItemId: string; quantity: number; unit: string; amountGrams: number }> = [];
  for (const correction of corrections) {
    if (!visible.has(correction.foodItemId)) continue;
    const grams = Number(correction.amountGrams);
    if (!Number.isFinite(grams) || grams <= 0) continue;

    if (isHiddenCategory(categories.get(correction.foodItemId))) {
      if (grams > HIDDEN_MAX_GRAMS * 5) continue;
    }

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
    items.push({ foodItemId: correction.foodItemId, quantity: grams, unit: "g", amountGrams: grams });
  }
  return items;
}

/** The computed preview of a voice meal — the numbers come from the DB. */
export interface VoiceMealPreview {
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
export async function previewVoiceMeal(
  userId: string,
  corrections: {
    mealType?: string;
    loggedAt?: string;
    notes?: string | null;
    items?: VoiceCorrection[];
  },
): Promise<VoiceResult<VoiceMealPreview>> {
  const validation = validateVoiceCorrectionsInput(corrections);
  if (!validation.valid) {
    return {
      ok: false,
      code: "VALIDATION_ERROR",
      messageFa: "اطلاعات ثبت معتبر نیست.",
      details: validation.issues,
    };
  }

  const items = await resolveCorrectionUnits(userId, corrections.items ?? []);
  if (items.length === 0) {
    return {
      ok: false,
      code: "VALIDATION_ERROR",
      messageFa: "هیچ قلم معتبری برای ثبت وجود ندارد.",
    };
  }

  const draft = await computeMealNutrition(userId, {
    mealType: corrections.mealType,
    loggedAt: corrections.loggedAt,
    source: "voice",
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
 * Log the meal the user confirmed from the voice recording.
 *
 * The recording is attached to the meal, so the user can hear what they
 * logged later. The nutrition is the snapshot the meal pipeline computes.
 */
export async function commitVoiceMeal(
  userId: string,
  input: {
    recordingId?: string | null;
    mealType?: string;
    loggedAt?: string;
    notes?: string | null;
    items?: VoiceCorrection[];
  },
): Promise<MealResult<MealView>> {
  const validation = validateVoiceCorrectionsInput(input);
  if (!validation.valid) {
    return {
      ok: false,
      code: "VALIDATION_ERROR",
      messageFa: "اطلاعات ثبت معتبر نیست.",
      details: validation.issues,
    };
  }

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
    source: "voice",
    notes: input.notes ?? null,
    items: items.map((item) => ({
      foodItemId: item.foodItemId,
      quantity: item.quantity,
      unit: item.unit,
      amountGrams: item.amountGrams,
    })),
  });

  if (!created.ok) return created;

  // Attach the recording to the meal it belongs to.
  if (input.recordingId) {
    const db = getDb();
    await db
      .update(schema.voiceRecordings)
      .set({ mealId: created.value.id })
      .where(
        and(
          eq(schema.voiceRecordings.id, input.recordingId),
          eq(schema.voiceRecordings.userId, userId),
        ),
      );
  }

  return created;
}

/** One correction line the user edited. */
export interface VoiceCorrection {
  foodItemId: string;
  amountGrams: number;
}

/** Minimal validation for the corrections payload. */
function validateVoiceCorrectionsInput(input: {
  mealType?: string;
  loggedAt?: string;
  notes?: string | null;
  items?: VoiceCorrection[];
}): { valid: boolean; issues?: Array<{ path: string; messageFa: string }> } {
  const issues: Array<{ path: string; messageFa: string }> = [];
  if (!isMealType(input.mealType)) {
    issues.push({ path: "mealType", messageFa: "نوع وعده را انتخاب کنید." });
  }
  const rawItems = Array.isArray(input.items) ? input.items : [];
  if (rawItems.length === 0) {
    issues.push({ path: "items", messageFa: "حداقل یک قلم به وعده اضافه کنید." });
  }
  rawItems.forEach((item, index) => {
    const at = `items[${index}]`;
    if (!item.foodItemId) {
      issues.push({ path: at, messageFa: "غذای هر قلم را انتخاب کنید." });
      return;
    }
    const grams = Number(item.amountGrams);
    if (!Number.isFinite(grams) || grams <= 0) {
      issues.push({ path: `${at}.amountGrams`, messageFa: "مقدار گرم معتبر نیست." });
    }
  });
  return { valid: issues.length === 0, issues: issues.length > 0 ? issues : undefined };
}

/** The voice analyses of the user — for the settings screen and the tests. */
export async function listVoiceAnalyses(userId: string): Promise<
  Array<{ id: string; status: string; createdAt: Date; transcript: string | null }>
> {
  const db = getDb();
  return (db
    .select({
      id: schema.aiUsageLogs.id,
      status: schema.aiUsageLogs.status,
      createdAt: schema.aiUsageLogs.createdAt,
    })
    .from(schema.aiUsageLogs)
    .where(
      and(
        eq(schema.aiUsageLogs.userId, userId),
        eq(schema.aiUsageLogs.feature, "voice_parse"),
      ),
    )
    .orderBy(desc(schema.aiUsageLogs.createdAt))) as unknown as Array<{
    id: string;
    status: string;
    createdAt: Date;
    transcript: string | null;
  }>;
}
