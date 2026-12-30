/**
 * P4-T02 — the AI tool registry (12 tools, spec 9.3) and the confirmation
 * flow for write tools.
 *
 * The 12 tools:
 *   read (9): get_user_profile · get_daily_summary · calculate_bmi ·
 *             calculate_energy · search_food · analyze_meal_image ·
 *             calculate_recipe · get_workout_plan · get_progress
 *   write (3): log_food · log_water · create_meal_plan
 *
 * Rules that must not be broken:
 * - Read tools answer from the user's real data and the health engine. They
 *   never invent numbers, and they never fabricate a food that is not in the
 *   reference database (search_food returns only real hits).
 * - Write tools NEVER write on their own. Executing one only stores a pending
 *   action (`ai_pending_actions`) with a human-readable proposal. The meal,
 *   the water log or the plan entries are written ONLY by `confirmAiAction`,
 *   which re-checks ownership, expiry and the draft's referents first.
 * - A confirmed action that fails to execute (e.g. the referenced food was
 *   deleted) is marked `failed` with the reason — never silently dropped, and
 *   never re-executed on a second confirm.
 * - Every number in a logged meal still comes from `food_nutrients` through
 *   the normal meal pipeline (`createMeal`); the tool only chooses which
 *   food and how many grams the user confirmed.
 */
import { randomUUID } from "node:crypto";
import { and, eq, lt } from "drizzle-orm";
import { getDb } from "@/data/db";
import { aiPendingActions, foodPortions } from "@/data/schema";
import { analyzeImage } from "@/server/ai-gateway";
import { createMeal, type MealView } from "@/server/meal-service";
import { buildDashboard, logWater } from "@/server/dashboard-service";
import { addRecipeToPlan, isValidPlanDate, type MealPlanEntryInput } from "@/server/meal-plan-service";
import { getProfileByUserId, getCurrentGoalRow } from "@/server/user-service";
import { getUserAllergies } from "@/server/profile-service";
import { searchFoods } from "@/server/food-service";
import { getRecipe } from "@/server/recipe-service";
import { getWorkoutPlan, listWorkoutPlans } from "@/server/workout-plan-service";
import { getWeeklyVolume } from "@/server/workout-history-service";
import { getWeightReport } from "@/server/weight-service";
import { calculateBmi } from "@/lib/health-engine";
import { isMealType, MEAL_TYPES, type MealType } from "@/lib/meal";

/* ------------------------------------------------------------------ types */

export interface AiToolDescriptor {
  id: string;
  nameFa: string;
  kind: "read" | "write";
  descriptionFa: string;
  argsFa: string;
}

export type ToolOutcome =
  | { ok: true; data: unknown }
  | { ok: false; code: string; messageFa: string; details?: unknown };

export type AiActionStatus = "pending" | "confirmed" | "rejected" | "expired" | "failed";

export interface AiActionView {
  id: string;
  toolId: string;
  status: AiActionStatus;
  /** The draft arguments (what will be written on confirm). */
  args: unknown;
  /** The outcome of a confirmed action (or the failure reason). */
  result: unknown;
  expiresAt: string;
  createdAt: string;
}

export type ConfirmAiActionResult =
  | { ok: true; action: AiActionView }
  | { ok: false; code: string; messageFa: string };

const DEFAULT_ACTION_TTL_MINUTES = 60;

function actionTtlMs(): number {
  const minutes = Number(process.env.AI_ACTION_TTL_MINUTES);
  return Number.isFinite(minutes) && minutes > 0
    ? minutes * 60 * 1000
    : DEFAULT_ACTION_TTL_MINUTES * 60 * 1000;
}

/* ------------------------------------------------------------- arg helpers */

function argString(args: Record<string, unknown>, key: string): string | null {
  const value = args[key];
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function argNumber(args: Record<string, unknown>, key: string): number | null {
  const value = args[key];
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value;
}

function invalid(messageFa: string, code = "VALIDATION_ERROR"): ToolOutcome {
  return { ok: false, code, messageFa };
}

/* --------------------------------------------------------------- read tools */

/** get_user_profile — the user's stored profile, goal snapshot and allergies. */
async function getUserProfileTool(userId: string): Promise<ToolOutcome> {
  const profile = await getProfileByUserId(userId);
  const goal = await getCurrentGoalRow(userId);
  const allergies = await getUserAllergies(userId);
  return {
    ok: true,
    data: {
      hasProfile: profile != null,
      profile: profile
        ? {
            sexForFormula: profile.sexForFormula,
            birthDate: profile.birthDate,
            heightCm: profile.heightCm,
            currentWeightKg: profile.currentWeightKg,
            activityLevel: profile.activityLevel,
          }
        : null,
      goal: goal
        ? {
            goalType: goal.goalType,
            activityLevel: goal.activityLevel,
            estimatedBmr: goal.estimatedBmr,
            estimatedTdee: goal.estimatedTdee,
            goalKcal: goal.goalKcal,
            formulaVersion: goal.formulaVersion,
          }
        : null,
      allergies,
      messageFa: profile
        ? null
        : "پروفایل سلامت هنوز تکمیل نشده؛ ابتدا آنبوردینگ را بشکنید تا دستیار بتواند بر اساس آن پاسخ دهد.",
    },
  };
}

/** get_daily_summary — today's dashboard numbers (all from real data). */
async function getDailySummaryTool(userId: string): Promise<ToolOutcome> {
  const dashboard = await buildDashboard(userId);
  return { ok: true, data: dashboard };
}

/** calculate_bmi — engine BMI with the screening note (never a diagnosis). */
async function calculateBmiTool(
  userId: string,
  args: Record<string, unknown>,
): Promise<ToolOutcome> {
  let weightKg = argNumber(args, "weightKg");
  let heightCm = argNumber(args, "heightCm");
  if (weightKg == null || heightCm == null) {
    const profile = await getProfileByUserId(userId);
    if (profile) {
      if (weightKg == null) weightKg = profile.currentWeightKg;
      if (heightCm == null) heightCm = profile.heightCm;
    }
  }
  if (weightKg == null || heightCm == null || weightKg <= 0 || heightCm <= 0) {
    return invalid("وزن (kg) و قد (cm) را fornece کنید یا پروفایل خود را کامل کنید.");
  }
  const result = calculateBmi(weightKg, heightCm);
  return { ok: true, data: { ...result, weightKg, heightCm } };
}

/** calculate_energy — the stored goal snapshot (never recomputed with guesses). */
async function calculateEnergyTool(userId: string): Promise<ToolOutcome> {
  const goal = await getCurrentGoalRow(userId);
  if (!goal) {
    return invalid("هدف کالری هنوز تنظیم نشده؛ ابتدا آنبوردینگ را بشکنید.", "NO_GOAL");
  }
  return {
    ok: true,
    data: {
      bmr: goal.estimatedBmr,
      tdee: goal.estimatedTdee,
      goalKcal: goal.goalKcal,
      formulaVersion: goal.formulaVersion,
      source: "goal_snapshot",
    },
  };
}

/** search_food — real hits from the reference database, never invented. */
async function searchFoodTool(args: Record<string, unknown>): Promise<ToolOutcome> {
  const query = argString(args, "query");
  if (!query) return invalid("عبارت جست‌وجو را ارائه دهید.");
  const limit = Math.min(Math.max(argNumber(args, "limit") ?? 5, 1), 20);
  const results = await searchFoods({ query, limit });
  return { ok: true, data: { query, count: results.length, results } };
}

/** analyze_meal_image — through the gateway; never claims fake nutrition. */
async function analyzeMealImageTool(
  userId: string,
  args: Record<string, unknown>,
): Promise<ToolOutcome> {
  const imageBase64 = argString(args, "imageBase64");
  const mimeType = argString(args, "mimeType");
  if (!imageBase64 || !mimeType) {
    return invalid("عکس (base64) و نوع میمِ آن لازم است.");
  }
  const prompt = argString(args, "prompt") ?? "این غذا چیست و چند تا است؟";
  const result = await analyzeImage({
    userId,
    feature: "photo_analysis",
    imageBase64,
    mimeType,
    prompt,
  });
  if (!result.ok) {
    return { ok: false, code: result.code ?? "AI_ERROR", messageFa: result.messageFa ?? "تحلیل ممکن نبود." };
  }
  return {
    ok: true,
    data: {
      simulated: result.simulated,
      content: result.content,
      analysis: result.analysis,
      parsed: result.parsed,
      provider: result.provider,
      model: result.model,
      noteFa: result.simulated
        ? "این تحلیل از شبیه‌ساز گیت‌وی است (کلید Provider تنظیم نشده). هیچ‌عددی از آن اعتبار ندارد؛ از مسیر دستی یا یک Provider واقعی استفاده کنید."
        : null,
    },
  };
}

/** calculate_recipe — per-serving nutrition computed from the reference DB. */
async function calculateRecipeTool(args: Record<string, unknown>): Promise<ToolOutcome> {
  const recipeId = argString(args, "recipeId");
  if (!recipeId) return invalid("شناسهٔ رسپی را ارائه دهید.");
  const recipe = await getRecipe(recipeId);
  if (!recipe) return invalid("رسپی یافت نشد.", "NOT_FOUND");
  const servings = Math.min(Math.max(argNumber(args, "servings") ?? 1, 1), 20);
  const perServing = recipe.perServing;
  const scale = (set: Record<string, number>) =>
    Object.fromEntries(Object.entries(set).map(([k, v]) => [k, Math.round(v * servings * 100) / 100]));
  return {
    ok: true,
    data: {
      recipeId,
      titleFa: recipe.titleFa,
      servings,
      perServing,
      total: recipe.total,
      forServings: scale(perServing as unknown as Record<string, number>),
    },
  };
}

/** get_workout_plan — the user's plans (or one plan by id). */
async function getWorkoutPlanTool(
  userId: string,
  args: Record<string, unknown>,
): Promise<ToolOutcome> {
  const planId = argString(args, "planId");
  if (planId) {
    const plan = await getWorkoutPlan(planId);
    if (!plan) return invalid("برنامه تمرینی یافت نشد.", "NOT_FOUND");
    return { ok: true, data: { plan } };
  }
  const plans = await listWorkoutPlans(userId);
  return { ok: true, data: { plans } };
}

/** get_progress — weight report + recent workout volume. */
async function getProgressTool(userId: string): Promise<ToolOutcome> {
  const weight = await getWeightReport(userId);
  const weeklyVolume = await getWeeklyVolume(userId, 8);
  return { ok: true, data: { weight, weeklyVolume } };
}

/* -------------------------------------------------------------- write tools */

export interface LogFoodDraft {
  foodItemId: string;
  amountGrams: number;
  mealType: MealType;
}

/** log_food — resolve the described food, then propose a meal to confirm. */
async function logFoodTool(
  userId: string,
  args: Record<string, unknown>,
): Promise<ToolOutcome> {
  const description = argString(args, "description");
  if (!description) return invalid("نام غذا را توضیح دهید.");

  const matches = await searchFoods({ query: description, limit: 5 });
  if (matches.length === 0) {
    return invalid(
      `غذایی با نام «${description}» در دیتابیس مرجع یافت نشد. دستیار never غذای ناشناخته را حدس نمی‌زند؛ از جست‌وجو یا ثبت دستی استفاده کنید.`,
      "NO_FOUND",
    );
  }
  const food = matches[0];

  let amountGrams = argNumber(args, "amountGrams");
  if (amountGrams == null || amountGrams <= 0) {
    amountGrams = await defaultPortionGrams(food.id);
  }
  amountGrams = Math.round(amountGrams);

  const mealTypeArg = argString(args, "mealType");
  const mealType: MealType = mealTypeArg && isMealType(mealTypeArg) ? mealTypeArg : "lunch";

  const draft: LogFoodDraft = { foodItemId: food.id, amountGrams, mealType };
  return {
    ok: true,
    data: {
      actionId: await createPendingAction(userId, "log_food", draft),
      proposal: {
        foodItemId: food.id,
        nameFa: food.nameFa,
        amountGrams,
        mealType,
        kcalEstimate: Math.round((food.kcalPer100g * amountGrams) / 100),
        noteFa: "وعده با این غذا و این مقدار بر اساس داده‌های دیتابیس مرجع ثبت می‌شود؛ فقط با تأیید شما ثبت می‌شود.",
      },
    },
  };
}

/** Default grams for a draft: the food's own default portion, else 100 g. */
async function defaultPortionGrams(foodItemId: string): Promise<number> {
  const db = getDb();
  const [row] = await db
    .select({ grams: foodPortions.gramsPerUnit })
    .from(foodPortions)
    .where(and(eq(foodPortions.foodItemId, foodItemId), eq(foodPortions.isDefault, true)))
    .limit(1);
  return row?.grams && row.grams > 0 ? row.grams : 100;
}

/** log_water — propose a water/beverage entry to confirm. */
async function logWaterTool(userId: string, args: Record<string, unknown>): Promise<ToolOutcome> {
  const amountMl = argNumber(args, "amountMl");
  if (amountMl == null || amountMl <= 0 || amountMl > 10_000) {
    return invalid("مقدار آب را در میلی‌لیتر (۰ < amountMl ≤ ۱۰۰۰۰۰) ارائه دهید.");
  }
  const beverageType = argString(args, "beverageType") ?? "water";
  const draft = { amountMl: Math.round(amountMl), beverageType };
  return {
    ok: true,
    data: {
      actionId: await createPendingAction(userId, "log_water", draft),
      proposal: { amountMl: draft.amountMl, beverageType, noteFa: "این قلم در تاریخچه آب ثبت می‌شود؛ فقط با تأیید شما ثبت می‌شود." },
    },
  };
}

export interface MealPlanDraftEntry extends MealPlanEntryInput {}

/** create_meal_plan — propose plan entries to confirm (validated, not written). */
async function createMealPlanTool(
  userId: string,
  args: Record<string, unknown>,
): Promise<ToolOutcome> {
  const rawEntries = args.entries;
  if (!Array.isArray(rawEntries) || rawEntries.length === 0) {
    return invalid("حداقل یک قلم برنامه (entries) لازم است.");
  }
  if (rawEntries.length > 21) {
    return invalid("بیش‌از ۲۱ قلم (۳ وعده × ۷ روز) به برنامه اضافه نمی‌شود.");
  }

  const entries: MealPlanDraftEntry[] = [];
  const proposal: Array<Record<string, unknown>> = [];
  for (const raw of rawEntries) {
    if (!raw || typeof raw !== "object") return invalid("اقلام برنامه باید اپیکت باشند.");
    const entry = raw as Record<string, unknown>;
    const recipeId = argString(entry, "recipeId");
    const plannedDate = argString(entry, "plannedDate");
    const mealTypeRaw = argString(entry, "mealType");
    if (!recipeId || !plannedDate || !mealTypeRaw) {
      return invalid("هر قلم باید recipeId، plannedDate و mealType داشته باشد.");
    }
    if (!isValidPlanDate(plannedDate)) {
      return invalid(`تاریخ برنامه نامعتبر است: ${plannedDate}`);
    }
    if (!isMealType(mealTypeRaw)) {
      return invalid(`نوع وعده نامعتبر است: ${mealTypeRaw}. گزینه‌ها: ${MEAL_TYPES.join("، ")}.`);
    }
    const servings = argNumber(entry, "servings");
    if (servings != null && (servings <= 0 || servings > 10)) {
      return invalid("تعداد پرس باید بین ۱ تا ۱۰ باشد.");
    }
    const recipe = await getRecipe(recipeId);
    if (!recipe) {
      return invalid(`رسپی یافت نشد: ${recipeId}`, "NOT_FOUND");
    }
    entries.push({
      plannedDate,
      mealType: mealTypeRaw,
      recipeId,
      servings: servings ?? 1,
    });
    proposal.push({
      plannedDate,
      mealType: mealTypeRaw,
      recipeId,
      titleFa: recipe.titleFa,
      servings: servings ?? 1,
      kcalPerServing: recipe.perServing.kcal,
    });
  }

  return {
    ok: true,
    data: {
      actionId: await createPendingAction(userId, "create_meal_plan", { entries }),
      proposal: {
        entries: proposal,
        noteFa: "این قلم‌ها به برنامه هفتگی اضافه می‌شوند؛ فقط با تأیید شما ثبت می‌شوند.",
      },
    },
  };
}

/* ------------------------------------------------------- pending actions */

async function createPendingAction(
  userId: string,
  toolId: string,
  args: unknown,
): Promise<string> {
  const db = getDb();
  const id = randomUUID();
  const expiresAt = new Date(Date.now() + actionTtlMs());
  await db.insert(aiPendingActions).values({
    id,
    userId,
    toolId,
    argsJson: JSON.stringify(args),
    status: "pending",
    expiresAt,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  return id;
}

/** Mark pending actions past their expiry as expired. Lazy sweep, no cron. */
export async function expireStaleActions(now = new Date()): Promise<number> {
  const db = getDb();
  const result = await db
    .update(aiPendingActions)
    .set({ status: "expired", updatedAt: now })
    .where(and(eq(aiPendingActions.status, "pending"), lt(aiPendingActions.expiresAt, now)))
    .returning({ id: aiPendingActions.id });
  return result.length;
}

async function loadActionView(row: {
  id: string;
  toolId: string;
  status: string;
  argsJson: string;
  resultJson: string | null;
  expiresAt: Date;
  createdAt: Date;
}): Promise<AiActionView> {
  return {
    id: row.id,
    toolId: row.toolId,
    status: row.status as AiActionStatus,
    args: safeParse(row.argsJson),
    result: row.resultJson == null ? null : safeParse(row.resultJson),
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/* ---------------------------------------------------------- confirmation */

/**
 * Confirm (or reject) a pending write action.
 *
 * Only the owner may resolve their own action; the row is fetched with the
 * user id, so another user's action is simply "not found". Expired actions
 * are swept first. A confirmed action whose execution fails is marked
 * `failed` with the reason and is never re-executed.
 */
export async function confirmAiAction(
  userId: string,
  actionId: string,
  confirm: boolean,
): Promise<ConfirmAiActionResult> {
  const db = getDb();
  await expireStaleActions();

  const [row] = await db
    .select()
    .from(aiPendingActions)
    .where(and(eq(aiPendingActions.id, actionId), eq(aiPendingActions.userId, userId)))
    .limit(1);
  if (!row) {
    return { ok: false, code: "NOT_FOUND", messageFa: "اقدام پیدا نشد." };
  }
  if (row.status === "expired") {
    return {
      ok: false,
      code: "ACTION_EXPIRED",
      messageFa: "این طرح زمان‌اعتبارش را از دست داده؛ دوباره از دستیار بخواهید.",
    };
  }
  if (row.status !== "pending") {
    return {
      ok: false,
      code: "ALREADY_RESOLVED",
      messageFa: `این اقدام قبلاً با وضعیت «${row.status}» پردازش شده است.`,
    };
  }

  if (!confirm) {
    await db
      .update(aiPendingActions)
      .set({ status: "rejected", updatedAt: new Date() })
      .where(eq(aiPendingActions.id, row.id));
    const [updated] = await db.select().from(aiPendingActions).where(eq(aiPendingActions.id, row.id)).limit(1);
    return { ok: true, action: await loadActionView(updated!) };
  }

  const args = safeParse(row.argsJson) as Record<string, unknown>;
  const outcome = await executeWriteAction(userId, row.toolId, args);

  await db
    .update(aiPendingActions)
    .set({
      status: outcome.ok ? "confirmed" : "failed",
      resultJson: JSON.stringify(outcome.ok ? outcome.data : { code: outcome.code, messageFa: outcome.messageFa }),
      updatedAt: new Date(),
    })
    .where(eq(aiPendingActions.id, row.id));

  const [updated] = await db.select().from(aiPendingActions).where(eq(aiPendingActions.id, row.id)).limit(1);
  return { ok: true, action: await loadActionView(updated!) };
}

/** Execute the write behind a confirmed action — the ONLY write path. */
async function executeWriteAction(
  userId: string,
  toolId: string,
  args: Record<string, unknown>,
): Promise<ToolOutcome> {
  if (toolId === "log_food") {
    const draft = args as unknown as LogFoodDraft;
    if (!draft?.foodItemId || !(draft.amountGrams > 0) || !isMealType(draft.mealType)) {
      return invalid("طرح ثبت غذا معتبر نیست.");
    }
    const meal = await createMeal(userId, {
      mealType: draft.mealType,
      source: "ai_assistant",
      items: [{ foodItemId: draft.foodItemId, amountGrams: draft.amountGrams }],
    });
    if (!meal.ok) {
      return { ok: false, code: meal.code, messageFa: meal.messageFa, details: meal.details };
    }
    return { ok: true, data: { meal: meal.value as MealView } };
  }

  if (toolId === "log_water") {
    const amountMl = args.amountMl;
    if (typeof amountMl !== "number" || amountMl <= 0 || amountMl > 10_000) {
      return invalid("مقدار آب معتبر نیست.");
    }
    const beverageType = typeof args.beverageType === "string" && args.beverageType.trim() ? args.beverageType : "water";
    const logged = await logWater(userId, amountMl, beverageType);
    return { ok: true, data: { water: logged } };
  }

  if (toolId === "create_meal_plan") {
    const entries = args.entries;
    if (!Array.isArray(entries) || entries.length === 0) {
      return invalid("طرح برنامه معتبر نیست.");
    }
    // Pre-validate everything before writing anything (no partial plans).
    for (const entry of entries) {
      const e = entry as MealPlanEntryInput;
      if (!e?.recipeId || !isValidPlanDate(e.plannedDate) || !isMealType(e.mealType)) {
        return invalid("یکی از قلم‌های برنامه معتبر نیست.");
      }
      if (!(await getRecipe(e.recipeId))) {
        return invalid(`رسپی یافت نشد: ${e.recipeId}`, "NOT_FOUND");
      }
    }
    const created: Array<Record<string, unknown>> = [];
    const failures: Array<Record<string, unknown>> = [];
    for (let i = 0; i < entries.length; i++) {
      const result = await addRecipeToPlan(userId, entries[i] as MealPlanEntryInput);
      if (result.ok) {
        created.push({ index: i, entry: result.value });
      } else {
        failures.push({ index: i, code: result.code, messageFa: result.messageFa });
      }
    }
    if (failures.length > 0) {
      return {
        ok: false,
        code: "PARTIAL_PLAN_FAILURE",
        messageFa: "برنامه کاملاً ثبت نشد. قلم‌های موفق ثبت شدند؛ قلم‌های ناموفق در details آمده‌اند.",
        details: { created, failures },
      };
    }
    return { ok: true, data: { created } };
  }

  return invalid("نوع اقدام شناخته نمی‌شود.", "UNKNOWN_TOOL");
}

/* --------------------------------------------------------------- registry */

interface AiTool extends AiToolDescriptor {
  execute: (userId: string, args: Record<string, unknown>) => Promise<ToolOutcome>;
}

const TOOLS: AiTool[] = [
  {
    id: "get_user_profile",
    nameFa: "ویژگی‌های کاربر",
    kind: "read",
    descriptionFa: "پروفایل سلامت، snapshot هدف و آلرژی‌های کاربر از دیتابیس واقعی.",
    argsFa: "بدون ورودی",
    execute: (userId) => getUserProfileTool(userId),
  },
  {
    id: "get_daily_summary",
    nameFa: "خلاصه روزانه",
    kind: "read",
    descriptionFa: "کالری/ماکرو/آب امروز از داده‌های ثبت‌شده واقعی.",
    argsFa: "بدون ورودی",
    execute: (userId) => getDailySummaryTool(userId),
  },
  {
    id: "calculate_bmi",
    nameFa: "محاسبه BMI",
    kind: "read",
    descriptionFa: "BMI از موتور سلامت با یادداشت غربالگری (هیچ‌وقت تشخيص).",
    argsFa: "weightKg? · heightCm? (که نشد از پروفایل)",
    execute: (userId, args) => calculateBmiTool(userId, args),
  },
  {
    id: "calculate_energy",
    nameFa: "محاسبه انرژی",
    kind: "read",
    descriptionFa: "BMR/TDEE/هدف کالری از snapshot هدف ذخیره‌شده.",
    argsFa: "بدون ورودی",
    execute: (userId) => calculateEnergyTool(userId),
  },
  {
    id: "search_food",
    nameFa: "جست‌وجوی غذا",
    kind: "read",
    descriptionFa: "جست‌وجو در دیتابیس مرجع غذا؛ هیچ‌غذای ساختگی بر نمی‌گردد.",
    argsFa: "query (الزامی) · limit?",
    execute: (_userId, args) => searchFoodTool(args),
  },
  {
    id: "analyze_meal_image",
    nameFa: "تحلیل تصویر غذا",
    kind: "read",
    descriptionFa: "تحلیل تصویر از طریق گیت‌وی AI؛ در حالت شبیه‌ساز اصلاً ادعای تحلیل واقعی ندارد.",
    argsFa: "imageBase64 · mimeType · prompt?",
    execute: (userId, args) => analyzeMealImageTool(userId, args),
  },
  {
    id: "calculate_recipe",
    nameFa: "محاسبه رسپی",
    kind: "read",
    descriptionFa: "ارزش غذایی رسپی از مواد مرجع، بر اساس تعداد پرس.",
    argsFa: "recipeId (الزامی) · servings?",
    execute: (_userId, args) => calculateRecipeTool(args),
  },
  {
    id: "get_workout_plan",
    nameFa: "برنامه تمرینی",
    kind: "read",
    descriptionFa: "برنامه‌های تمرینی کاربر (یا یک برنامه با planId).",
    argsFa: "planId?",
    execute: (userId, args) => getWorkoutPlanTool(userId, args),
  },
  {
    id: "get_progress",
    nameFa: "پیشرفت",
    kind: "read",
    descriptionFa: "گزارش روند وزن و حجم تمرینی چند هفته اخیر.",
    argsFa: "بدون ورودی",
    execute: (userId) => getProgressTool(userId),
  },
  {
    id: "log_food",
    nameFa: "ثبت غذا",
    kind: "write",
    descriptionFa: "پیش‌نویس ثبت یک وعده بر اساس توضیح غذا؛ فقط با تأیید کاربر ثبت می‌شود.",
    argsFa: "description (الزامی) · amountGrams? · mealType?",
    execute: (userId, args) => logFoodTool(userId, args),
  },
  {
    id: "log_water",
    nameFa: "ثبت آب",
    kind: "write",
    descriptionFa: "پیش‌نویس ثبت یک قلم آب/نوشیدنی؛ فقط با تأیید کاربر ثبت می‌شود.",
    argsFa: "amountMl (الزامی) · beverageType?",
    execute: (userId, args) => logWaterTool(userId, args),
  },
  {
    id: "create_meal_plan",
    nameFa: "ساخت برنامه غذایی",
    kind: "write",
    descriptionFa: "پیش‌نویس اضافه‌شدن قلم‌های رسپی به برنامه هفتگی؛ فقط با تأیید کاربر ثبت می‌شود.",
    argsFa: "entries: [{ recipeId, plannedDate, mealType, servings? }]",
    execute: (userId, args) => createMealPlanTool(userId, args),
  },
];

/** Public descriptors (no executors) for the tools list endpoint. */
export function listAiTools(): AiToolDescriptor[] {
  return TOOLS.map(({ execute, ...descriptor }) => {
    void execute;
    return descriptor;
  });
}

/** Execute a tool by id. Write tools return a pending action id. */
export async function executeAiTool(
  userId: string,
  toolId: string,
  args: Record<string, unknown>,
): Promise<ToolOutcome> {
  const tool = TOOLS.find((t) => t.id === toolId);
  if (!tool) {
    return invalid("ابزاری با این شناسه وجود ندارد.", "UNKNOWN_TOOL");
  }
  return tool.execute(userId, args);
}

/** The write tools that require confirmation. */
export function isWriteTool(toolId: string): boolean {
  return TOOLS.some((t) => t.id === toolId && t.kind === "write");
}
