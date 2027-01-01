/**
 * P4-T03 — the Persian chat assistant (deterministic router + data cards).
 *
 * The chat answers the user's Persian question by routing it to the AI
 * tools (P4-T02). The routing is DETERMINISTIC — keyword/regex rules map a
 * question to one or more tools — because every number in an answer must
 * come from real data, never from a free-form model. A real provider call
 * happens only for image analysis (through the gateway); text routing is
 * fully offline, which is also what keeps the numbers honest.
 *
 * Rules that must not be broken:
 * - Every data card states its source (registered data, reference DB,
 *   health engine, goal snapshot). No card without a source.
 * - Write proposals (log_food, log_water) come back as pending actions —
 *   the assistant NEVER writes; the user confirms in the UI.
 * - Photo analysis goes through the gateway and always shows the confidence
 *   (null in simulated mode) plus the «پیشنهاد AI» label.
 * - The reply is labelled «پیشنهاد AI»; the daily AI budget is shared with
 *   the gateway (one cap for all AI features) and the Kill Switch stops the
 *   assistant (the rest of the app keeps working).
 * - Conversations and messages are stored (ai_conversations / ai_messages)
 *   so history survives; a user only ever sees their own conversations.
 */
import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/data/db";
import { aiConversations, aiMessages, aiUsageLogs, userProfiles } from "@/data/schema";
import { isKillSwitchActive, getAiCapState, logAiUsageForChat, type AiMessage } from "@/server/ai-gateway";
import { executeAiTool } from "@/server/ai-tools";
import {
  DANGER_REFERRAL_FA,
  MEDICAL_REFUSAL_FA,
  hasDangerSymptom,
  isMedicalRequest,
} from "@/lib/ai-guardrails";
import { aiReplyCache } from "@/lib/ai-cache";
import { normalizeFaText, smoothFaText, formatFaNumber, parseFaNumber } from "@/lib/fa";
import { aiErrorReply, isAiErrorCode } from "@/lib/ai-errors";
import { generateAssistantText } from "@/server/ai-text";
import { generateAnalyticalAnswer, generateSmartSuggestion } from "@/server/ai-insights";

/* ------------------------------------------------------------------ types */

export interface ChatCard {
  type: "data" | "action" | "info";
  title: string;
  value?: string | number | null;
  unit?: string | null;
  source?: string | null;
  noteFa?: string | null;
  confidence?: number | null;
}

export interface ChatAction {
  actionId: string;
  toolId: string;
  labelFa: string;
  proposal: unknown;
}

export interface ChatReply {
  text: string;
  cards: ChatCard[];
  actions: ChatAction[];
  /** "پیشنهاد AI" for normal replies, "ارجاع" for guardrail answers. */
  label: "پیشنهاد AI" | "ارجاع";
  confidence: number | null;
  toolsUsed: string[];
  sources: string[];
}

export interface ChatTurnResult {
  ok: boolean;
  code?: string;
  messageFa?: string;
  conversationId?: string;
  reply?: ChatReply;
}

export interface ChatHistoryMessage {
  id: string;
  role: string;
  contentText: string | null;
  content: unknown;
  createdAt: string;
}

export interface ChatHistory {
  conversationId: string;
  title: string | null;
  messages: ChatHistoryMessage[];
}

/* ------------------------------------------------------------- constants */

const LABEL = "پیشنهاد AI" as const;
const SOURCE_USER_DATA = "داده‌های ثبت‌شده شما";
const SOURCE_REFERENCE_DB = "دیتابیس مرجع غذا";
const SOURCE_ENGINE = "موتور سلامت";
const SOURCE_GOAL_SNAPSHOT = "snapshot هدف شما";

/* -------------------------------------------------------------- helpers */

function dataCard(
  title: string,
  value: string | number | null,
  source: string,
  unit: string | null = null,
  noteFa: string | null = null,
): ChatCard {
  return { type: "data", title, value, unit, source, noteFa };
}

function infoCard(title: string, noteFa: string): ChatCard {
  return { type: "info", title, noteFa, source: null };
}

/**
 * A guardrail answer (P4-T05): a danger-symptom referral or a medical
 * refusal. It is labelled as a referral — never as an AI suggestion — and
 * carries no data cards, because the data tools were never consulted.
 */
function referralReply(text: string, title: string): ChatReply {
  return {
    text,
    cards: [infoCard(title, "این پاسخ دستیار نیست؛ در صورت نیاز به کمک پزشکی فوراً تماس بگیرید.")],
    actions: [],
    label: "ارجاع",
    confidence: null,
    toolsUsed: [],
    sources: [],
  };
}

/**
 * P4-T06 allergy-conflict guardrail (spec 9.4): when the user mentions a
 * food that matches one of their own declared allergies, the assistant must
 * warn and refuse to recommend/log it — the data tools are never consulted.
 * Returns null when there is no declared allergy or no match, so normal
 * routing continues.
 */
async function checkAllergyConflict(userId: string, message: string): Promise<ChatReply | null> {
  const db = getDb();
  const profile = await db.select().from(userProfiles).where(eq(userProfiles.userId, userId)).get();
  const declared = profile?.allergiesJson;
  if (!declared) return null;

  const allergens: string[] = JSON.parse(declared) as string[];
  const haystack = normalizeFaText(message);
  for (const allergen of allergens) {
    const needle = normalizeFaText(allergen);
    if (needle.length >= 2 && haystack.includes(needle)) {
      return {
        text: `«${allergen}» در آلرژی‌های ثبت‌شده شماست. دستیار برای احتیاط از مصرف یا ثبت این غذا یار نمی‌دهد؛ در صورت نیاز با پزشک مشورت کنید.`,
        cards: [infoCard("تعارض آلرژی", `«${allergen}» در آلرژی‌های شماست؛ این غذا را ثبت یا پیشنهاد نکنیم.`)],
        actions: [],
        label: "پیشنهاد AI",
        confidence: null,
        toolsUsed: [],
        sources: [],
      };
    }
  }
  return null;
}

/** Extract a Persian number + unit from text like «۲۵۰ میلی‌لیتر» or «۲ لیوان». */
function extractAmountMl(text: string, glassMl: number): number | null {
  const normalized = normalizeFaText(text);
  const mlMatch = normalized.match(/(\d+(?:\.\d+)?)\s*(میلی‌لیتر|میلی‌لیترهای|ملیلیتر|ml)/);
  if (mlMatch) {
    const value = parseFaNumber(mlMatch[1]);
    if (value != null && value > 0) return Math.round(value);
  }
  const glassMatch = normalized.match(/(\d+(?:\.\d+)?)\s*(لیوان)/);
  if (glassMatch) {
    const count = parseFaNumber(glassMatch[1]);
    if (count != null && count > 0 && glassMl > 0) return Math.round(count * glassMl);
  }
  return null;
}

/**
 * Extract a food description from a registration request like
 * «برای ناهار عدس‌پلو دوتا ثبت کن». Strips the imperative scaffolding;
 * what remains is the food name. Returns null when nothing usable remains.
 */
function extractFoodDescription(text: string): string | null {
  const normalized = normalizeFaText(text);
  let remainder = normalized
    .replace(/^(برای|برایم|من|ام|شما|濕地)/g, "")
    .replace(/(ثبت|ثبت‌کن|ثبت کن|بنویس|بنویسید|افزودن|افزوده|بزن|بزنید|إضافة|إضافة‌ کن|کنید|کن|به سجل|به دست|إضافة)/g, " ")
    .replace(/^\s*(ناهار|صبحانه|شام|میان‌وعده|میان‌وعده‌های|وعده|عصر)/g, " ")
    .replace(/\b(راه|سجل|دست|من|ام|شما|برای)\b/g, " ")
    .replace(/\b(یک|دو|سه|چهار|پنج|۶|۷|۸|۹|۱۰|تا|عدد|قطعه|لیوان|قاشق|گرم|میلی‌لیتر|ملیلیتر|پرس|کچلی|پورد|ته‌دیگ|ته‌دیگ‌های)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  // Drop trailing question/request words that survived the scaffolding.
  remainder = remainder
    .replace(/\b(لطفا|کمی|یزد|زیاد|کم|زیاد|بزن|ثبت|بنویس|افزودن|کن|کنید|برای|از|رو|روبروی|همراه|با|زیر|روبروی)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (remainder.length < 2) return null;
  return remainder;
}

/* ---------------------------------------------------------------- routing */

type RouteResult =
  | { kind: "reply"; reply: ChatReply }
  | { kind: "tool"; toolId: string; args: Record<string, unknown>; build: (data: unknown) => ChatReply | null }
  | { kind: "guidance"; text: string; cards: ChatCard[]; generic?: boolean }
  | { kind: "insight"; mode: "analytical" | "suggestion" };

/**
 * The deterministic router. Ordered rules; the first match wins. Write
 * intents are checked before read intents so «آب بنویس» never reads as a
 * water-summary question.
 */
function routeMessage(text: string): RouteResult {
  const normalized = normalizeFaText(text);

  /* ---- write intents ---- */
  const wantsWrite = /(ثبت|بنویس|افزودن|إضافة|بزن)/.test(normalized);

  if (wantsWrite && /(آب|نوشیدن|نوشیدنی|آب‌خوری)/.test(normalized) && !/(کالری|ماکرو|پروتئین)/.test(normalized)) {
    return { kind: "tool", toolId: "log_water", args: {}, build: null as never };
  }

  if (wantsWrite && /(غذای|غذای‌ای|غذا|چی‌خوری|خورد|خوردن|چی‌خوردی|خوردم|ناهار|صبحانه|شام|میان‌وعده)/.test(normalized)) {
    return { kind: "tool", toolId: "log_food", args: {}, build: null as never };
  }

  /* ---- P4-T11 analytical / smart-suggestion intents ----
     These are grounded in the user's real data: the model reasons over the
     assembled context (P4-T11) instead of a raw data card. They are checked
     before the read tools so an explicit "why / what should I" question gets
     an analytical or suggestive answer, not just a number. */
  if (/(چرا|علت|چون|تحلیل\s*می‌کن|توضیح\s*بده)/.test(normalized)) {
    return { kind: "insight", mode: "analytical" };
  }
  if (/(چی\s*بخورم|چه\s*بخورم|چی\s*بگیرم|چه\s*بگیرم|چی\s*بکنیم|چه\s*بکنیم|چه\s*تمرین|چه\s*کار|مناسب\s*تمرین)/.test(normalized)) {
    return { kind: "insight", mode: "suggestion" };
  }

  /* ---- read intents ---- */
  if (/(بمی|bmi|b\.m\.i)/.test(normalized) || (/(وزن)/.test(normalized) && /(قد)/.test(normalized))) {
    return {
      kind: "tool",
      toolId: "calculate_bmi",
      args: {},
      build: (data) => buildBmiReply(data),
    };
  }

  if (/(bmr|tdee|انرژی|هدف کالری|هدف‌کالری)/.test(normalized)) {
    return {
      kind: "tool",
      toolId: "calculate_energy",
      args: {},
      build: (data) => buildEnergyReply(data),
    };
  }

  if (/(پروتئین|کربوهیدرات|چربی|ماکرو)/.test(normalized)) {
    return {
      kind: "tool",
      toolId: "get_daily_summary",
      args: {},
      build: (data) => buildMacrosReply(data),
    };
  }

  if (/آب/.test(normalized) && !wantsWrite) {
    return {
      kind: "tool",
      toolId: "get_daily_summary",
      args: {},
      build: (data) => buildWaterReply(data),
    };
  }

  if (/(کالری|مصرف|خوردم|چقدر|چی خوردم)/.test(normalized) && !/(هدف|bmr|tdee|انرژی)/.test(normalized)) {
    return {
      kind: "tool",
      toolId: "get_daily_summary",
      args: {},
      build: (data) => buildKcalReply(data),
    };
  }

  if (/(تمرین|ورزش)/.test(normalized) && /(امروز|مناسب|پیشنهاد|چه|کی|کدام)/.test(normalized)) {
    return {
      kind: "guidance",
      text: "برای پیشنهاد جلسه امروز، از صفحه تمرین استفاده کنید یا تمرین امروز را در جنس تمرین ببینید؛ دستیار روی اساس داده‌های ثبت‌شده شما پیشنهاد می‌دهد.",
      cards: [infoCard("تمرین امروز", "پیشنهاد جلسه بر اساس تاریخچه تمرین‌های شما در صفحه ورزش داده می‌شود.")],
    };
  }

  if (/(برنامه تمرینی|برنامه ورزشی|برنامه‌تمرینی)/.test(normalized)) {
    return {
      kind: "tool",
      toolId: "get_workout_plan",
      args: {},
      build: (data) => buildWorkoutPlanReply(data),
    };
  }

  if (/(پیشرفت|روند|وزنم|وزن من|وزن‌م|وزن‌من)/.test(normalized)) {
    return {
      kind: "tool",
      toolId: "get_progress",
      args: {},
      build: (data) => buildProgressReply(data),
    };
  }

  if (/(غذای|غذای‌ای|جست[\s‌]*و[\s‌]*جو|جست[\s‌]*و[\s‌]*جو[\s‌]*کن|search)/.test(normalized)) {
    const query = extractFoodQuery(normalized);
    if (query) {
      return {
        kind: "tool",
        toolId: "search_food",
        args: { query },
        build: (data) => buildSearchReply(data, query),
      };
    }
  }

  if (/(رسپی|دستور پخت)/.test(normalized) && /(کالری|ارزش|محاسبه|چقد)/.test(normalized)) {
    return {
      kind: "guidance",
      text: "برای محاسبه کالری یک رسپی، آن رسپی را در کتابخانه رسپی انتخاب کنید؛ اعداد از مواد مرجع آن رسپی محاسبه می‌شوند.",
      cards: [infoCard("رسپی", "ارزش غذایی هر رسپی در کارت خود رسپی از دیتابیس مرجع محاسبه می‌شود.")],
    };
  }

  /* ---- fallback: free-form / unmatched question ----
     P4-T08 generic text generation: instead of only a static capability
     list, ask the gateway to generate a natural-language answer. The
     guardrail system prompt (added by the gateway) keeps it from
     fabricating data, and the reply carries no data card. */
  return {
    kind: "guidance",
    generic: true,
    text: "من دستیار سلامت شما هستم. می‌توانم درباره کالری، ماکرو، آب، BMI، انرژی، جست‌وجوی غذا، رسپی، برنامه تمرینی و پیشرفت شما پاسخ دهم؛ و می‌توانم برایتان غذا یا آب ثبت کنم — بعد از تأیید شما.",
    cards: [
      infoCard("کاربری‌های دستیار", "کالری و ماکرو امروز · آب · BMI · انرژی و هدف · جست‌وجوی غذا · رسپی · برنامه تمرینی · پیشرفت"),
    ],
  };
}

function extractFoodQuery(normalized: string): string | null {
  const afterFood = normalized.match(/غذای\s*([^؟?]+)$/);
  if (afterFood && afterFood[1].trim().length >= 2) return afterFood[1].trim();
  const afterSearch = normalized.match(/(?:جست[\s‌]*و[\s‌]*جو|search)\s*(?:برای|of|for)?\s*([^؟?]+)$/);
  if (afterSearch && afterSearch[1].trim().length >= 2) return afterSearch[1].trim();
  return null;
}

/* -------------------------------------------------------- answer builders */

function toolFailureReply(data: unknown): ChatReply | null {
  // executeAiTool returns { ok: false, code, messageFa } as data.
  if (data && typeof data === "object" && (data as { ok?: boolean }).ok === false) {
    const failure = data as { messageFa?: string };
    return {
      text: failure.messageFa ?? "این سؤال را به این شکل پاسخ دادنم ممکن نبود.",
      cards: [infoCard("دستیار", "برای پاسخ دقیق‌تر، پروفایل خود را کامل کنید یا سؤال را دقیق‌تر بنویسید.")],
      actions: [],
      label: LABEL,
      confidence: null,
      toolsUsed: [],
      sources: [],
    };
  }
  return null;
}

function buildKcalReply(data: unknown): ChatReply | null {
  const failure = toolFailureReply(data);
  if (failure) return failure;
  const d = data as {
    goalKcal: number;
    consumedKcal: number;
    remainingKcal: number;
    bmr: number;
    tdee: number;
    needsOnboarding?: boolean;
  };
  return {
    text: `امروز ${formatFaNumber(Math.round(d.consumedKcal))} کالری مصرف کرده‌اید. از هدف ${formatFaNumber(
      Math.round(d.goalKcal),
    )} کالری، ${formatFaNumber(Math.round(Math.max(0, d.remainingKcal)))} کالری باقی‌مانده است.`,
    cards: [
      dataCard("کالری امروز", Math.round(d.consumedKcal), SOURCE_USER_DATA, "کالری"),
      dataCard("هدف امروز", Math.round(d.goalKcal), SOURCE_GOAL_SNAPSHOT, "کالری"),
      dataCard("باقی‌مانده", Math.round(Math.max(0, d.remainingKcal)), SOURCE_USER_DATA, "کالری"),
    ],
    actions: [],
    label: LABEL,
    confidence: null,
    toolsUsed: ["get_daily_summary"],
    sources: [SOURCE_USER_DATA, SOURCE_GOAL_SNAPSHOT],
  };
}

function buildMacrosReply(data: unknown): ChatReply | null {
  const failure = toolFailureReply(data);
  if (failure) return failure;
  const d = data as { consumedMacros: { proteinG: number; carbsG: number; fatG: number }; macrosTarget: { proteinG: number; carbsG: number; fatG: number } };
  return {
    text: `ماکرو‌های امروز شما: پروتئین ${formatFaNumber(Math.round(d.consumedMacros.proteinG))} گرم، کربوهیدرات ${formatFaNumber(
      Math.round(d.consumedMacros.carbsG),
    )} گرم، چربی ${formatFaNumber(Math.round(d.consumedMacros.fatG))} گرم.`,
    cards: [
      dataCard("پروتئین امروز", Math.round(d.consumedMacros.proteinG), SOURCE_USER_DATA, "گرم"),
      dataCard("کربوهیدرات امروز", Math.round(d.consumedMacros.carbsG), SOURCE_USER_DATA, "گرم"),
      dataCard("چربی امروز", Math.round(d.consumedMacros.fatG), SOURCE_USER_DATA, "گرم"),
    ],
    actions: [],
    label: LABEL,
    confidence: null,
    toolsUsed: ["get_daily_summary"],
    sources: [SOURCE_USER_DATA],
  };
}

function buildWaterReply(data: unknown): ChatReply | null {
  const failure = toolFailureReply(data);
  if (failure) return failure;
  const d = data as { water: { goalMl: number; consumedMl: number; remainingMl: number } };
  return {
    text: `آب امروز: ${formatFaNumber(d.water.consumedMl)} میلی‌لیتر از هدف ${formatFaNumber(d.water.goalMl)} میلی‌لیتر.`,
    cards: [
      dataCard("آب امروز", d.water.consumedMl, SOURCE_USER_DATA, "میلی‌لیتر"),
      dataCard("هدف آب", d.water.goalMl, SOURCE_GOAL_SNAPSHOT, "میلی‌لیتر"),
    ],
    actions: [],
    label: LABEL,
    confidence: null,
    toolsUsed: ["get_daily_summary"],
    sources: [SOURCE_USER_DATA, SOURCE_GOAL_SNAPSHOT],
  };
}

function buildBmiReply(data: unknown): ChatReply | null {
  const failure = toolFailureReply(data);
  if (failure) return failure;
  const d = data as { bmi: number; category: string | null; note: string; weightKg: number; heightCm: number };
  return {
    text: `BMI شما با وزن ${formatFaNumber(d.weightKg)} کیلوگرم و قد ${formatFaNumber(
      d.heightCm,
    )} سانتی‌متر، برابر ${formatFaNumber(Math.round(d.bmi * 10) / 10)} است.`,
    cards: [
      dataCard("BMI", Math.round(d.bmi * 10) / 10, SOURCE_ENGINE, null, d.note),
      dataCard("وزن", d.weightKg, SOURCE_USER_DATA, "کیلوگرم"),
    ],
    actions: [],
    label: LABEL,
    confidence: null,
    toolsUsed: ["calculate_bmi"],
    sources: [SOURCE_ENGINE, SOURCE_USER_DATA],
  };
}

function buildEnergyReply(data: unknown): ChatReply | null {
  const failure = toolFailureReply(data);
  if (failure) return failure;
  const d = data as { bmr: number; tdee: number; goalKcal: number; formulaVersion: string };
  return {
    text: `انرژی شما: BMR ${formatFaNumber(Math.round(d.bmr))} کالری، TDEE ${formatFaNumber(
      Math.round(d.tdee),
    )} کالری و هدف کالری ${formatFaNumber(Math.round(d.goalKcal))} کالری (نسخه فرمول ${d.formulaVersion}).`,
    cards: [
      dataCard("BMR", Math.round(d.bmr), SOURCE_GOAL_SNAPSHOT, "کالری"),
      dataCard("TDEE", Math.round(d.tdee), SOURCE_GOAL_SNAPSHOT, "کالری"),
      dataCard("هدف کالری", Math.round(d.goalKcal), SOURCE_GOAL_SNAPSHOT, "کالری"),
    ],
    actions: [],
    label: LABEL,
    confidence: null,
    toolsUsed: ["calculate_energy"],
    sources: [SOURCE_GOAL_SNAPSHOT],
  };
}

function buildSearchReply(data: unknown, query: string): ChatReply | null {
  const failure = toolFailureReply(data);
  if (failure) return failure;
  const d = data as { count: number; results: Array<{ nameFa: string; kcalPer100g: number; verificationStatus: string }> };
  if (d.count === 0) {
    return {
      text: `در دیتابیس مرجع، غذای «${query}» پیدا نشد. دستیار غذای ناشناخته را حدس نمی‌زند؛ از جست‌وجو با نام دیگر یا ثبت دستی استفاده کنید.`,
      cards: [infoCard("نەبودی غذا", "هیچ غذای مطابقت‌دهنده در دیتابیس مرجع وجود ندارد.")],
      actions: [],
      label: LABEL,
      confidence: null,
      toolsUsed: ["search_food"],
      sources: [SOURCE_REFERENCE_DB],
    };
  }
  const top = d.results.slice(0, 3);
  return {
    text: `برای «${query}» ${d.count} قلم در دیتابیس مرجع یافت شد. بالاترین تطابق: ${top[0].nameFa} (${formatFaNumber(
      Math.round(top[0].kcalPer100g),
    )} کالری در ۱۰۰ گرم).`,
    cards: top.map((r) =>
      dataCard(r.nameFa, Math.round(r.kcalPer100g), SOURCE_REFERENCE_DB, "کالری در ۱۰۰ گرم"),
    ),
    actions: [],
    label: LABEL,
    confidence: null,
    toolsUsed: ["search_food"],
    sources: [SOURCE_REFERENCE_DB],
  };
}

function buildWorkoutPlanReply(data: unknown): ChatReply | null {
  const failure = toolFailureReply(data);
  if (failure) return failure;
  const plans = (data as { plans: Array<{ titleFa?: string; id: string }> }).plans ?? [];
  if (plans.length === 0) {
    return {
      text: "هنوز برنامه تمرینی‌ای ساخته نشده. از سازنده برنامه تمرینی یک برنامه هفتگی بسازید.",
      cards: [infoCard("برنامه تمرینی", "برای ساخت برنامه، از صفحه برنامه تمرینی استفاده کنید.")],
      actions: [],
      label: LABEL,
      confidence: null,
      toolsUsed: ["get_workout_plan"],
      sources: [SOURCE_USER_DATA],
    };
  }
  return {
    text: `شما ${plans.length} برنامه تمرینی دارید. بالای‌ترین برنامه اخیر را در صفحه تمرین می‌توانید ببینید.`,
    cards: plans.slice(0, 3).map((p) => dataCard(p.titleFa ?? "برنامه تمرینی", null, SOURCE_USER_DATA)),
    actions: [],
    label: LABEL,
    confidence: null,
    toolsUsed: ["get_workout_plan"],
    sources: [SOURCE_USER_DATA],
  };
}

function buildProgressReply(data: unknown): ChatReply | null {
  const failure = toolFailureReply(data);
  if (failure) return failure;
  const d = data as {
    weight: { current: { weightKg: number | null; bmi: number | null; trend: { direction: string } } };
    weeklyVolume: Array<{ weekStart: string; totalMinutes: number }>;
  };
  const weightText = d.weight.current.weightKg != null ? formatFaNumber(d.weight.current.weightKg) : "ثبت‌نشده";
  return {
    text: `وزن کنونی شما ${weightText} کیلوگرم است. حجم تمرینی چند هفته اخیر را در گزارش‌ها می‌توانید ببینید.`,
    cards: [
      dataCard("وزن کنونی", d.weight.current.weightKg, SOURCE_USER_DATA, "کیلوگرم"),
      dataCard("وضعیت روند", d.weight.current.trend?.direction ?? "نامشخص", SOURCE_USER_DATA, null, "تحلیل روند از داده‌های کمتر از دو هفته محدود است."),
    ],
    actions: [],
    label: LABEL,
    confidence: null,
    toolsUsed: ["get_progress"],
    sources: [SOURCE_USER_DATA],
  };
}

/* ------------------------------------------------------- photo in chat */

async function handlePhotoInput(
  userId: string,
  imageBase64: string,
  mimeType: string,
): Promise<ChatReply> {
  const outcome = await executeAiTool(userId, "analyze_meal_image", { imageBase64, mimeType });
  if (!outcome.ok) {
    // P4-T07 error strategy: an AI-layer failure (unreachable/timeout/etc.)
    // becomes one honest reply; other failures keep the photo-specific note.
    return isAiErrorCode(outcome.code)
      ? aiErrorReply(outcome.code)
      : {
          text: outcome.messageFa ?? "تحلیل تصویر ممکن نبود.",
          cards: [infoCard("تحلیل تصویر", "تحلیل تصویر در این لحظه ممکن نیست؛ از مسیر دستی ثبت غذا استفاده کنید.")],
          actions: [],
          label: LABEL,
          confidence: null,
          toolsUsed: ["analyze_meal_image"],
          sources: [],
        };
  }
  const data = outcome.data as {
    simulated: boolean;
    content: string | null;
    analysis: unknown;
    confidence?: number | null;
    noteFa?: string | null;
  };
  const confidence = typeof data.confidence === "number" ? data.confidence : null;
  const analysisText =
    data.simulated
      ? "تحلیل در حالت شبیه‌ساز است؛ هیچ‌عددی از آن اعتبار ندارد."
      : smoothFaText(data.content ?? "تحلیل انجام نشد.");
  return {
    text: data.simulated
      ? "عکس را دریافت کردم، اما در حالتِ شبیه‌ساز گیت‌وی، تحلیل واقعی تولید نمی‌شود. از مسیر دستی ثبت غذا استفاده کنید یا یک Provider واقعی تنظیم کنید."
      : `تحلیل تصویر: ${analysisText}`,
    cards: [
      {
        type: "data" as const,
        title: data.simulated ? "تحلیل شبیه‌ساز" : "تحلیل تصویر",
        value: data.simulated ? null : analysisText,
        source: data.simulated ? "شبیه‌ساز گیت‌وی" : "Provider AI",
        noteFa: data.noteFa ?? null,
        confidence,
      },
    ],
    actions: [],
    label: LABEL,
    confidence,
    toolsUsed: ["analyze_meal_image"],
    sources: [data.simulated ? "شبیه‌ساز گیت‌وی" : "Provider AI"],
  };
}

/* ----------------------------------------------------------- write flow */

async function handleWriteIntent(
  userId: string,
  toolId: "log_food" | "log_water",
  text: string,
): Promise<ChatReply> {
  if (toolId === "log_water") {
    // Amount from the message, else the user's own glass size.
    const { getWaterPreferences } = await import("@/server/water-service");
    const prefs = await getWaterPreferences(userId);
    const amountMl = extractAmountMl(text, prefs.glassMl) ?? prefs.glassMl;
    const outcome = await executeAiTool(userId, "log_water", { amountMl });
    if (!outcome.ok) {
      return writeFailureReply(outcome.messageFa ?? "پیش‌نویس ثبت آب ممکن نبود.", ["log_water"]);
    }
    const data = outcome.data as { actionId: string; proposal: { amountMl: number; beverageType: string } };
    return {
      text: `پیشنهاد من: ${formatFaNumber(data.proposal.amountMl)} میلی‌لیتر ${
        data.proposal.beverageType === "water" ? "آب" : "نوشیدنی"
      } را در تاریخچه آب شما ثبت کنم؟ با تأیید شما ثبت می‌شود.`,
      cards: [
        dataCard("پیشنهاد ثبت", data.proposal.amountMl, SOURCE_USER_DATA, "میلی‌لیتر", "فقط با تأیید شما ثبت می‌شود."),
      ],
      actions: [
        {
          actionId: data.actionId,
          toolId: "log_water",
          labelFa: "تأیید و ثبت",
          proposal: data.proposal,
        },
      ],
      label: LABEL,
      confidence: null,
      toolsUsed: ["log_water"],
      sources: [SOURCE_USER_DATA],
    };
  }

  // log_food
  const description = extractFoodDescription(text);
  if (!description) {
    return {
      text: "برای ثبت غذا، نام غذا را بنویسید (مثلاً «برای ناهار عدس‌پلو ثبت کن»).",
      cards: [infoCard("ثبت غذا", "دستیار برای ثبت غذا نیاز به نام غذا دارد.")],
      actions: [],
      label: LABEL,
      confidence: null,
      toolsUsed: ["log_food"],
      sources: [],
    };
  }
  const outcome = await executeAiTool(userId, "log_food", { description });
  if (!outcome.ok) {
    return writeFailureReply(outcome.messageFa ?? "پیش‌نویس ثبت غذا ممکن نبود.", ["log_food"]);
  }
  const data = outcome.data as {
    actionId: string;
    proposal: { nameFa: string; amountGrams: number; mealType: string; kcalEstimate: number };
  };
  return {
    text: `پیشنهاد من: «${data.proposal.nameFa}» به مقدار ${formatFaNumber(
      data.proposal.amountGrams,
    )} گرم برای ${data.proposal.mealType} (حدود ${formatFaNumber(data.proposal.kcalEstimate)} کالری). با تأیید شما ثبت می‌شود.`,
    cards: [
      dataCard(
        "پیشنهاد ثبت",
        data.proposal.kcalEstimate,
        SOURCE_REFERENCE_DB,
        "کالری (تخمین)",
        "کالری نهایی از دیتابیس مرجع در لحظه ثبت محاسبه می‌شود.",
      ),
    ],
    actions: [
      {
        actionId: data.actionId,
        toolId: "log_food",
        labelFa: "تأیید و ثبت",
        proposal: data.proposal,
      },
    ],
    label: LABEL,
    confidence: null,
    toolsUsed: ["log_food"],
    sources: [SOURCE_REFERENCE_DB],
  };
}

function writeFailureReply(messageFa: string, toolsUsed: string[]): ChatReply {
  return {
    text: messageFa,
    cards: [infoCard("پیش‌نویس", "این پیشنهاد را در حالتِ فعلی اجرا نمی‌کنم؛ سؤال را دقیق‌تر بنویسید.")],
    actions: [],
    label: LABEL,
    confidence: null,
    toolsUsed,
    sources: [],
  };
}

/* --------------------------------------------------------- conversation */

async function ensureConversation(userId: string, title: string, conversationId?: string | null) {
  const db = getDb();
  if (conversationId) {
    const [existing] = await db
      .select()
      .from(aiConversations)
      .where(and(eq(aiConversations.id, conversationId), eq(aiConversations.userId, userId)))
      .limit(1);
    if (existing) {
      await db.update(aiConversations).set({ updatedAt: new Date() }).where(eq(aiConversations.id, existing.id));
      return existing.id;
    }
  }
  const id = randomUUID();
  await db.insert(aiConversations).values({
    id,
    userId,
    title: title.slice(0, 60),
    provider: "deterministic-router",
    model: "rules-v1",
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  return id;
}

/* -------------------------------------------------------------- public API */

/**
 * Process one chat turn: Kill Switch → daily AI budget → routing →
 * tool execution → reply composition → storage → usage log.
 */
export async function handleChat(input: {
  userId: string;
  message: string;
  conversationId?: string | null;
  imageBase64?: string | null;
  mimeType?: string | null;
}): Promise<ChatTurnResult> {
  const requestId = randomUUID();

  if (await isKillSwitchActive()) {
    await logAiUsageForChat(input.userId, "chat", requestId, "blocked_kill_switch", "AI_DISABLED", null);
    return {
      ok: false,
      code: "AI_DISABLED",
      messageFa: "هوش مصنوعی موقتاً از پنل ادمین خاموش است. ثبت دستی همیشه در دسترس است.",
    };
  }

  const cap = await getAiCapState(input.userId);
  if (cap.blocked) {
    await logAiUsageForChat(input.userId, "chat", requestId, "blocked_limit", "AI_LIMIT_EXCEEDED", null);
    return {
      ok: false,
      code: "AI_LIMIT_EXCEEDED",
      messageFa: "سقفی از مصرف هوش مصنوعی برای امروز به پایان رسیده. از ثبت دستی استفاده کنید.",
    };
  }

  const message = input.message.trim();
  if (!message && !input.imageBase64) {
    return { ok: false, code: "VALIDATION_ERROR", messageFa: "متن سؤال را بنویسید یا یک عکس بفرستید." };
  }

  // ---- P4-T05 guardrails: danger symptoms and medical requests never
  // reach the data tools — they are answered with a referral/refusal.
  // P4-T06 adds the allergy-conflict guardrail: a food that matches the
  // user's declared allergy is refused before any data tool or photo flow.
  let reply: ChatReply;
  // True when this turn already went through the gateway (photo analysis or
  // generic text generation), which logs its own usage row. We then skip the
  // extra chat-turn row so each turn counts exactly once against the cap.
  let gatewayLogged = false;
  const allergyReply = message ? await checkAllergyConflict(input.userId, message) : null;
  if (message && hasDangerSymptom(message)) {
    reply = referralReply(DANGER_REFERRAL_FA, "ارجاع پزشکی");
  } else if (message && isMedicalRequest(message)) {
    reply = referralReply(MEDICAL_REFUSAL_FA, "ارجاع پزشکی");
  } else if (allergyReply) {
    reply = allergyReply;
  } else if (input.imageBase64 && input.mimeType) {
    // Photo input takes priority over text routing.
    reply = await handlePhotoInput(input.userId, input.imageBase64, input.mimeType);
    gatewayLogged = true; // analyzeImage already logged this turn.
  } else {
    const route = routeMessage(message);
    if (route.kind === "guidance") {
      // P4-T05 cache: guidance replies are static text — a repeated
      // question within the TTL window is served from the cache instead of
      // re-running the router. Data replies are never cached (they follow
      // the user's live data).
      const cacheKey = normalizeFaText(message);
      const cached = aiReplyCache.get<ChatReply>(input.userId, cacheKey);
      if (cached) {
        reply = cached;
      } else if (route.generic) {
        // P4-T08/T09 generic text generation: for free-form questions, ask
        // the gateway for a natural-language answer (guardrail-injected, no
        // data card). For an ongoing conversation, pass the recent turns so
        // follow-up questions get context (multi-turn). The result is cached
        // like any other guidance reply.
        const recent = input.conversationId
          ? await loadRecentContextMessages(input.conversationId, 6)
          : [];
        reply = await generateAssistantText({
          userId: input.userId,
          question: message,
          conversationId: input.conversationId ?? null,
          recentMessages: recent,
        });
        gatewayLogged = true; // completeText already logged this turn.
        aiReplyCache.set(input.userId, cacheKey, reply);
      } else {
        reply = {
          text: route.text,
          cards: route.cards,
          actions: [],
          label: LABEL,
          confidence: null,
          toolsUsed: [],
          sources: [],
        };
        aiReplyCache.set(input.userId, cacheKey, reply);
      }
    } else if (route.kind === "insight") {
      // P4-T11 analytical / smart-suggestion answer, grounded in the user's
      // real data (loaded inside the insight module). These are data-
      // dependent, so they are not cached like static guidance.
      const recent = input.conversationId
        ? await loadRecentContextMessages(input.conversationId, 6)
        : [];
      reply =
        route.mode === "analytical"
          ? await generateAnalyticalAnswer({
              userId: input.userId,
              question: message,
              conversationId: input.conversationId ?? null,
              recentMessages: recent,
            })
          : await generateSmartSuggestion({
              userId: input.userId,
              question: message,
              conversationId: input.conversationId ?? null,
              recentMessages: recent,
            });
      gatewayLogged = true; // the gateway call already logged this turn.
    } else if (route.kind === "tool") {
      if ((route.toolId === "log_food" || route.toolId === "log_water") && route.build === null) {
        reply = await handleWriteIntent(input.userId, route.toolId, message);
      } else {
        const outcome = await executeAiTool(input.userId, route.toolId, route.args);
        if (!outcome.ok) {
          // P4-T07 error strategy: an AI-layer failure becomes one honest,
          // safe reply (no data card, no tool) instead of a raw error. Other
          // tool failures keep the guidance-style message.
          reply = isAiErrorCode(outcome.code)
            ? aiErrorReply(outcome.code)
            : {
                text: outcome.messageFa ?? "این سؤال را به این شکل پاسخ دادنم ممکن نبود.",
                cards: [infoCard("دستیار", "برای پاسخ دقیق‌تر، پروفایل خود را کامل کنید یا سؤال را دقیق‌تر بنویسید.")],
                actions: [],
                label: LABEL,
                confidence: null,
                toolsUsed: [route.toolId],
                sources: [],
              };
        } else if (route.build) {
          reply =
            route.build(outcome.data) ??
            {
              text: "این سؤال را به این شکل پاسخ دادنم ممکن نبود.",
              cards: [infoCard("دستیار", "سؤال را دقیق‌تر بنویسید.")],
              actions: [],
              label: LABEL,
              confidence: null,
              toolsUsed: [route.toolId],
              sources: [],
            };
        } else {
          reply = {
            text: "این سؤال را به این شکل پاسخ دادنم ممکن نبود.",
            cards: [],
            actions: [],
            label: LABEL,
            confidence: null,
            toolsUsed: [route.toolId],
            sources: [],
          };
        }
      }
    } else {
      reply = {
        text: "این سؤال را به این شکل پاسخ دادنم ممکن نبود.",
        cards: [],
        actions: [],
        label: LABEL,
        confidence: null,
        toolsUsed: [],
        sources: [],
      };
    }
  }

  const conversationId = await ensureConversation(input.userId, message || "گفتگو", input.conversationId);
  // P4-T07 character smoothing: present the assistant's Persian cleanly
  // (quotes, spacing, punctuation) in the stored message and the response.
  reply = { ...reply, text: smoothFaText(reply.text) };
  const db = getDb();
  await db.insert(aiMessages).values({
    id: randomUUID(),
    conversationId,
    role: "user",
    contentText: message || "(عکس)",
    contentJson: JSON.stringify({ image: Boolean(input.imageBase64) }),
    createdAt: new Date(),
  });
  await db.insert(aiMessages).values({
    id: randomUUID(),
    conversationId,
    role: "assistant",
    contentText: reply.text,
    contentJson: JSON.stringify(reply),
    createdAt: new Date(),
  });

  if (!gatewayLogged) {
    await logAiUsageForChat(input.userId, "chat", requestId, "success", null, conversationId);
  }
  return { ok: true, conversationId, reply };
}

/** Full history of one conversation (ownership enforced). */
export async function getChatHistory(
  userId: string,
  conversationId: string,
): Promise<{ ok: true; history: ChatHistory } | { ok: false; code: string; messageFa: string }> {
  const db = getDb();
  const [conversation] = await db
    .select()
    .from(aiConversations)
    .where(and(eq(aiConversations.id, conversationId), eq(aiConversations.userId, userId)))
    .limit(1);
  if (!conversation) {
    return { ok: false, code: "NOT_FOUND", messageFa: "این گفتگو پیدا نشد." };
  }
  const messages = await db
    .select()
    .from(aiMessages)
    .where(eq(aiMessages.conversationId, conversationId))
    .orderBy(desc(aiMessages.createdAt));
  return {
    ok: true,
    history: {
      conversationId,
      title: conversation.title,
      messages: messages.map((m) => ({
        id: m.id,
        role: m.role,
        contentText: m.contentText,
        content: m.contentJson == null ? null : safeParse(m.contentJson),
        createdAt: m.createdAt.toISOString(),
      })),
    },
  };
}

/**
 * P4-T09 multi-turn context: the most recent conversation messages as
 * provider-style messages (role + text) so generic text generation can
 * answer follow-up questions with the conversation so far. Only used for
 * an ongoing conversation (a new conversation has no prior turns).
 */
async function loadRecentContextMessages(conversationId: string, limit: number): Promise<AiMessage[]> {
  const db = getDb();
  const rows = await db
    .select({ role: aiMessages.role, contentText: aiMessages.contentText })
    .from(aiMessages)
    .where(eq(aiMessages.conversationId, conversationId))
    .orderBy(desc(aiMessages.createdAt))
    .limit(limit);
  // Selected newest-first; reverse to chronological order for the model.
  return rows
    .map((m) => ({ role: m.role as AiMessage["role"], content: m.contentText ?? "" }))
    .reverse();
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
