/**
 * P4-T01 — the server-side AI Gateway (Provider-agnostic) + Kill Switch.
 *
 * This is the ONLY place that talks to an AI provider. Everything downstream
 * (chat in P4-T03, photo analysis in P4-T04, plans, workouts) goes through
 * `completeText` / `analyzeImage` so that the same rules always apply:
 *
 * - The provider API key lives ONLY in server env (AI_PROVIDER_API_KEY /
 *   AI_FALLBACK_API_KEY). It never reaches the database, the frontend, or a
 *   log. The DB singleton `ai_gateway_settings` stores only non-secret,
 *   admin-tunable config: kill switch, model names, provider display name,
 *   base URL.
 * - Kill Switch: when active, EVERY gateway call is refused (status
 *   `blocked_kill_switch`, error code AI_DISABLED) and logged. The rest of
 *   the app keeps working — manual logging always stays available.
 * - Daily cap: the user's plan `limits_json.aiRequestsPerDay` bounds how
 *   many gateway calls per day actually reach a provider (or the simulator).
 *   Exceeding it is logged as `blocked_limit` and refused.
 * - Failure policy: live mode tries the primary provider, then the fallback
 *   provider, then returns an error result. It NEVER silently degrades to the
 *   simulator — a simulated answer presented as a real AI answer would be
 *   dishonest. The simulator is used ONLY when no key is configured at all.
 * - Every call is logged to `ai_usage_logs` (tokens, cost in micro-USD,
 *   latency, status, request id) — one row per gateway request.
 *
 * Mode: "live" when AI_PROVIDER_API_KEY is set, otherwise "simulated"
 * (deterministic, honest, cost 0). Real key connection (D-03) is finalized
 * here; until then the simulator keeps the app fully functional offline.
 */
import { randomUUID } from "node:crypto";
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { getDb } from "@/data/db";
import {
  aiGatewaySettings,
  aiUsageLogs,
  auditLogs,
  subscriptionPlans,
  subscriptions,
} from "@/data/schema";
import { SYSTEM_PROMPT_FA } from "@/lib/ai-guardrails";
import { smoothFaText } from "@/lib/fa";

/* ------------------------------------------------------------------ types */

export type AiMode = "live" | "simulated";

export type AiUsageStatus = "success" | "error" | "blocked_limit" | "blocked_kill_switch";

export interface GatewayStatus {
  mode: AiMode;
  killSwitchActive: boolean;
  textModel: string;
  imageModel: string;
  provider: string;
  baseUrl: string;
  timeoutMs: number;
}

export interface AiMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface AiTextResult {
  ok: boolean;
  /** Present when ok. */
  text?: string;
  /** Present when !ok — a stable machine code. */
  code?: string;
  messageFa?: string;
  requestId: string;
  provider: string;
  model: string;
  mode: AiMode;
  tokensIn: number;
  tokensOut: number;
  costMicroUsd: number;
  latencyMs: number | null;
}

export interface AiImageResult {
  ok: boolean;
  /** true when the answer came from the simulator, never from a real model. */
  simulated?: boolean;
  /** Raw model text (live mode). */
  content?: string | null;
  /** Parsed JSON object when the model returned one (live mode). */
  analysis?: unknown;
  parsed?: boolean;
  code?: string;
  messageFa?: string;
  requestId: string;
  provider: string;
  model: string;
  mode: AiMode;
  tokensIn: number;
  tokensOut: number;
  costMicroUsd: number;
  latencyMs: number | null;
}

/* ------------------------------------------------------------ constants */

const SINGLETON_ID = "global";
export const DEFAULT_TEXT_MODEL = "gpt-4o-mini";
export const DEFAULT_IMAGE_MODEL = "gpt-4o-mini";
const DEFAULT_TIMEOUT_MS = 30_000;
/** Default provider pricing in micro-USD per 1M tokens (admin-tunable via env). */
const DEFAULT_COST_IN_MICRO_PER_M = 150_000; // $0.15 / 1M input tokens
const DEFAULT_COST_OUT_MICRO_PER_M = 600_000; // $0.60 / 1M output tokens
const DEFAULT_IMAGE_COST_MICRO = 5_000; // $0.005 / image

/* --------------------------------------------------------- settings row */

interface GatewaySettingsRow {
  killSwitchActive: boolean;
  textModel: string;
  imageModel: string;
  provider: string;
  baseUrl: string;
}

/** Read the singleton config row, creating it on first use (idempotent). */
export async function getGatewaySettings(): Promise<GatewaySettingsRow> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(aiGatewaySettings)
    .where(eq(aiGatewaySettings.id, SINGLETON_ID))
    .limit(1);
  if (row) return row;
  await db.insert(aiGatewaySettings).values({ id: SINGLETON_ID }).onConflictDoNothing();
  const [created] = await db
    .select()
    .from(aiGatewaySettings)
    .where(eq(aiGatewaySettings.id, SINGLETON_ID))
    .limit(1);
  return created!;
}

function resolveModel(stored: string, envKey: string, fallback: string): string {
  return stored?.trim() || process.env[envKey]?.trim() || fallback;
}

function getTimeoutMs(): number {
  const raw = Number(process.env.AI_REQUEST_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_TIMEOUT_MS;
}

/** Public, secret-free gateway state (kill switch + resolved model config). */
export async function getGatewayStatus(): Promise<GatewayStatus> {
  const settings = await getGatewaySettings();
  return {
    mode: resolveMode(),
    killSwitchActive: settings.killSwitchActive,
    textModel: resolveModel(settings.textModel, "AI_TEXT_MODEL", DEFAULT_TEXT_MODEL),
    imageModel: resolveModel(settings.imageModel, "AI_IMAGE_MODEL", DEFAULT_IMAGE_MODEL),
    provider: settings.provider?.trim() || process.env.AI_PROVIDER_NAME?.trim() || "openai-compatible",
    baseUrl: settings.baseUrl?.trim() || process.env.AI_PROVIDER_BASE_URL?.trim() || "",
    timeoutMs: getTimeoutMs(),
  };
}

/* ----------------------------------------------------------- kill switch */

/** Whether the global AI kill switch is currently active. */
export async function isKillSwitchActive(): Promise<boolean> {
  return (await getGatewaySettings()).killSwitchActive;
}

async function writeAudit(
  actorUserId: string,
  action: string,
  entityType: string,
  entityId: string,
  beforeJson: unknown,
  afterJson: unknown,
) {
  const db = getDb();
  await db.insert(auditLogs).values({
    id: randomUUID(),
    actorUserId,
    actorRoleKey: "super_admin",
    action,
    entityType,
    entityId,
    beforeJson: beforeJson == null ? null : JSON.stringify(beforeJson),
    afterJson: afterJson == null ? null : JSON.stringify(afterJson),
    createdAt: new Date(),
  });
}

/**
 * Toggle the global kill switch. EVERY subsequent gateway call is refused
 * (and logged) until it is switched back off. The action is audit-logged.
 */
export async function setKillSwitch(active: boolean, actorUserId: string): Promise<GatewayStatus> {
  const db = getDb();
  const before = await getGatewaySettings();
  await db
    .update(aiGatewaySettings)
    .set({ killSwitchActive: active, updatedAt: new Date() })
    .where(eq(aiGatewaySettings.id, SINGLETON_ID));
  await writeAudit(
    actorUserId,
    "ai.kill_switch",
    "ai_gateway_settings",
    SINGLETON_ID,
    { killSwitchActive: before.killSwitchActive },
    { killSwitchActive: active },
  );
  return getGatewayStatus();
}

/** Admin-tunable, non-secret gateway config (model names, provider, base URL). */
export async function updateGatewayConfig(
  input: { textModel?: string; imageModel?: string; provider?: string; baseUrl?: string },
  actorUserId: string,
): Promise<GatewayStatus> {
  const db = getDb();
  const before = await getGatewaySettings();
  const patch: Record<string, string> = {};
  if (typeof input.textModel === "string") patch.textModel = input.textModel.trim().slice(0, 120);
  if (typeof input.imageModel === "string") patch.imageModel = input.imageModel.trim().slice(0, 120);
  if (typeof input.provider === "string") patch.provider = input.provider.trim().slice(0, 120);
  if (typeof input.baseUrl === "string") {
    const baseUrl = input.baseUrl.trim().slice(0, 500);
    if (baseUrl && !/^https?:\/\/.+/i.test(baseUrl)) {
      return { ...await getGatewayStatus(), baseUrl: before.baseUrl };
    }
    patch.baseUrl = baseUrl;
  }
  if (Object.keys(patch).length > 0) {
    await db
      .update(aiGatewaySettings)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(aiGatewaySettings.id, SINGLETON_ID));
    await writeAudit(actorUserId, "ai.config.update", "ai_gateway_settings", SINGLETON_ID, before, {
      ...before,
      ...patch,
    });
  }
  return getGatewayStatus();
}

/* --------------------------------------------------------------- mode */

function resolveMode(): AiMode {
  return process.env.AI_PROVIDER_API_KEY ? "live" : "simulated";
}

/* ---------------------------------------------------------- usage logging */

interface UsageLogInput {
  userId: string;
  feature: string;
  conversationId?: string | null;
  provider: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
  costMicroUsd: number;
  latencyMs: number | null;
  status: AiUsageStatus;
  errorCode: string | null;
  requestId: string;
}

/** One usage row per gateway request — the single source for AI cost/caps. */
async function logAiUsage(entry: UsageLogInput) {
  const db = getDb();
  await db.insert(aiUsageLogs).values({
    id: randomUUID(),
    userId: entry.userId,
    conversationId: entry.conversationId ?? null,
    feature: entry.feature,
    provider: entry.provider,
    model: entry.model,
    tokensIn: entry.tokensIn,
    tokensOut: entry.tokensOut,
    costMicroUsd: entry.costMicroUsd,
    latencyMs: entry.latencyMs,
    status: entry.status,
    errorCode: entry.errorCode,
    requestId: entry.requestId,
    createdAt: new Date(),
  });
}

/**
 * Log one chat-turn usage row (P4-T03). Text routing is a deterministic
 * local router — it consumes no provider tokens, so tokens/cost are 0 —
 * but the turn still counts against the user's shared daily AI budget.
 */
export async function logAiUsageForChat(
  userId: string,
  feature: string,
  requestId: string,
  status: AiUsageStatus,
  errorCode: string | null,
  conversationId?: string | null,
) {
  await logAiUsage({
    userId,
    feature,
    conversationId,
    provider: "deterministic-router",
    model: "rules-v1",
    tokensIn: 0,
    tokensOut: 0,
    costMicroUsd: 0,
    latencyMs: null,
    status,
    errorCode,
    requestId,
  });
}

/** Estimate tokens from text (~4 chars/token) — used only in simulated mode. */
function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function computeCostMicroUsd(tokensIn: number, tokensOut: number, imageCount: number): number {
  const inRate = Number(process.env.AI_TEXT_COST_IN_MICRO_PER_M) || DEFAULT_COST_IN_MICRO_PER_M;
  const outRate = Number(process.env.AI_TEXT_COST_OUT_MICRO_PER_M) || DEFAULT_COST_OUT_MICRO_PER_M;
  const imageCost = Number(process.env.AI_IMAGE_COST_MICRO) || DEFAULT_IMAGE_COST_MICRO;
  return Math.round(
    (tokensIn * inRate + tokensOut * outRate) / 1_000_000 + imageCount * imageCost,
  );
}

/* ----------------------------------------------------------- daily cap */

/** The daily AI request cap of the user's active plan (null = unlimited). */
export async function getUserDailyAiLimit(userId: string): Promise<number | null> {
  const db = getDb();
  const [sub] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.userId, userId))
    .orderBy(sql`${subscriptions.currentPeriodEnd} DESC`)
    .limit(1);
  if (!sub) return null;
  const [plan] = await db
    .select()
    .from(subscriptionPlans)
    .where(eq(subscriptionPlans.id, sub.planId))
    .limit(1);
  if (!plan) return null;
  try {
    const limits = JSON.parse(plan.limitsJson) as { aiRequestsPerDay?: number };
    return typeof limits.aiRequestsPerDay === "number" ? limits.aiRequestsPerDay : null;
  } catch {
    return null;
  }
}

/**
 * The user's AI budget state: how many of today's requests actually reached
 * a provider (or the simulator) versus the plan's daily cap. Refused calls
 * (kill switch, over-limit) never consume quota and are never counted.
 * One shared budget across all AI features (chat, photo analysis, …).
 */
export async function getAiCapState(
  userId: string,
): Promise<{ blocked: boolean; limit: number | null; used: number }> {
  const limit = await getUserDailyAiLimit(userId);
  if (limit == null) return { blocked: false, limit, used: 0 };
  const db = getDb();
  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  const [row] = await db
    .select({ count: sql<number>`count(*)` })
    .from(aiUsageLogs)
    .where(
      and(
        eq(aiUsageLogs.userId, userId),
        gte(aiUsageLogs.createdAt, dayStart),
        inArray(aiUsageLogs.status, ["success", "error"]),
      ),
    );
  const used = row?.count ?? 0;
  return { blocked: used >= limit, limit, used };
}

async function checkDailyCap(userId: string) {
  return getAiCapState(userId);
}

/* --------------------------------------------------------- provider chain */

interface ProviderConfig {
  name: string;
  baseUrl: string;
  apiKey: string;
  isFallback: boolean;
}

/** Primary provider from env + DB override, then the optional fallback. */
function buildProviderChain(): ProviderConfig[] {
  const chain: ProviderConfig[] = [];
  const primaryKey = process.env.AI_PROVIDER_API_KEY;
  if (primaryKey) {
    chain.push({
      name: process.env.AI_PROVIDER_NAME?.trim() || "openai-compatible",
      baseUrl: "", // resolved per-call from settings/env
      apiKey: primaryKey,
      isFallback: false,
    });
  }
  const fallbackKey = process.env.AI_FALLBACK_API_KEY;
  if (fallbackKey) {
    chain.push({
      name: process.env.AI_FALLBACK_NAME?.trim() || "fallback",
      baseUrl: process.env.AI_FALLBACK_BASE_URL?.trim() || "",
      apiKey: fallbackKey,
      isFallback: true,
    });
  }
  return chain;
}

function resolveBaseUrl(settings: GatewaySettingsRow, provider: ProviderConfig): string {
  if (provider.isFallback) return provider.baseUrl;
  return settings.baseUrl?.trim() || process.env.AI_PROVIDER_BASE_URL?.trim() || "";
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

interface ProviderUsage {
  tokensIn: number;
  tokensOut: number;
}

interface ProviderCompletion {
  text: string;
  usage: ProviderUsage;
}

/** OpenAI-compatible message: text content, or a parts array (vision). */
type ProviderMessage = {
  role: "system" | "user" | "assistant";
  content: string | Array<Record<string, unknown>>;
};

async function callProviderChat(
  provider: ProviderConfig,
  baseUrl: string,
  model: string,
  messages: ProviderMessage[],
  timeoutMs: number,
): Promise<ProviderCompletion> {
  if (!baseUrl) {
    const err = new Error("AI_PROVIDER_NOT_CONFIGURED");
    (err as Error & { code?: string }).code = "AI_PROVIDER_NOT_CONFIGURED";
    throw err;
  }
  const url = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
  let response: Response;
  try {
    response = await fetchWithTimeout(
      url,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${provider.apiKey}`,
        },
        body: JSON.stringify({ model, messages, temperature: 0.2 }),
      },
      timeoutMs,
    );
  } catch (e) {
    const err = e as Error & { code?: string };
    if (err.name === "AbortError" || err.code === "ABORT_ERR") {
      const timeoutErr = new Error("AI_PROVIDER_TIMEOUT") as Error & { code?: string };
      timeoutErr.code = "AI_PROVIDER_TIMEOUT";
      throw timeoutErr;
    }
    const err2 = new Error("AI_PROVIDER_UNREACHABLE") as Error & { code?: string };
    err2.code = "AI_PROVIDER_UNREACHABLE";
    throw err2;
  }
  if (!response.ok) {
    const err = new Error(`AI_PROVIDER_HTTP_${response.status}`) as Error & { code?: string };
    err.code = `AI_PROVIDER_HTTP_${response.status}`;
    throw err;
  }
  const body = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const text = body.choices?.[0]?.message?.content ?? "";
  return {
    text,
    usage: {
      tokensIn: body.usage?.prompt_tokens ?? estimateTokens(JSON.stringify(messages)),
      tokensOut: body.usage?.completion_tokens ?? estimateTokens(text),
    },
  };
}

function providerErrorMessage(code: string): string {
  switch (code) {
    case "AI_DISABLED":
      return "هوش مصنوعی موقتاً از پنل ادمین خاموش است. ثبت دستی همیشه در دسترس است.";
    case "AI_LIMIT_EXCEEDED":
      return "سقفی از مصرف هوش مصنوعی برای امروز به پایان رسیده. از دست‌نویس یا ثبت دستی استفاده کنید.";
    case "AI_PROVIDER_NOT_CONFIGURED":
      return "گیت‌وی Provider مجهز نشده است. کلید Provider باید روی سرور تنظیم شود.";
    case "AI_PROVIDER_TIMEOUT":
      return "Provider هوش مصنوعی زمان‌بندی شده‌است. می‌توانید دوباره تلاش کنید یا مسیر دستی را انتخاب کنید.";
    case "AI_PROVIDER_UNREACHABLE":
      return "به Provider هوش مصنوعی نمی‌توان وصل شد. ثبت دستی همیشه در دسترس است.";
    default:
      if (code.startsWith("AI_PROVIDER_HTTP_")) {
        return `Provider هوش مصنوعی پاسخ نامناسب داده (${code.slice(-3)}). می‌توانید دوباره تلاش کنید یا مسیر دستی را انتخاب کنید.`;
      }
      return "خطای Provider هوش مصنوعی. ثبت دستی همیشه در دسترس است.";
  }
}

/* ------------------------------------------------------ simulated answers */

/** Deterministic, clearly-labelled simulator answer (used when no key set). */
function simulatedCompletion(messages: AiMessage[]): string {
  const userMessages = messages.filter((m) => m.role === "user");
  const lastUser = userMessages[userMessages.length - 1];
  const topic = (lastUser?.content ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  const priorCount = userMessages.length - 1;
  const contextNote =
    priorCount > 0
      ? ` این پاسخ بر اساس گفتگوی قبلی شما (${priorCount} سوال پیش‌تر) در این نشست است.`
      : "";
  return `[شبیه‌ساز گیت‌وی AI — حالت بدون کلید Provider] سوال شما را دریافت کردم: «${topic || "سؤال"}».${contextNote} در این حالت، پاسخ واقعی از Provider تولید نمی‌شود؛ این مسیر برای توسعه و تست است و هرگز به‌عنوان تحلیل واقعی نمایش داده نمی‌شود.`;
}

/* ------------------------------------------------------------- public API */

/**
 * Text completion through the gateway: kill switch → daily cap → provider
 * chain (primary → fallback) → error. Always logs exactly one usage row.
 */
export async function completeText(input: {
  userId: string;
  feature: string;
  messages: AiMessage[];
  model?: string;
  conversationId?: string | null;
}): Promise<AiTextResult> {
  const requestId = randomUUID();
  const settings = await getGatewaySettings();

  if (settings.killSwitchActive) {
    await logAiUsage({
      userId: input.userId,
      feature: input.feature,
      conversationId: input.conversationId,
      provider: "killed",
      model: "-",
      tokensIn: 0,
      tokensOut: 0,
      costMicroUsd: 0,
      latencyMs: null,
      status: "blocked_kill_switch",
      errorCode: "AI_DISABLED",
      requestId,
    });
    return {
      ok: false,
      code: "AI_DISABLED",
      messageFa: providerErrorMessage("AI_DISABLED"),
      requestId,
      provider: "killed",
      model: "-",
      mode: resolveMode(),
      tokensIn: 0,
      tokensOut: 0,
      costMicroUsd: 0,
      latencyMs: null,
    };
  }

  const cap = await checkDailyCap(input.userId);
  if (cap.blocked) {
    await logAiUsage({
      userId: input.userId,
      feature: input.feature,
      conversationId: input.conversationId,
      provider: resolveMode() === "live" ? "gateway" : "simulated",
      model: input.model || resolveModel(settings.textModel, "AI_TEXT_MODEL", DEFAULT_TEXT_MODEL),
      tokensIn: 0,
      tokensOut: 0,
      costMicroUsd: 0,
      latencyMs: null,
      status: "blocked_limit",
      errorCode: "AI_LIMIT_EXCEEDED",
      requestId,
    });
    return {
      ok: false,
      code: "AI_LIMIT_EXCEEDED",
      messageFa: providerErrorMessage("AI_LIMIT_EXCEEDED"),
      requestId,
      provider: "gateway",
      model: "-",
      mode: resolveMode(),
      tokensIn: 0,
      tokensOut: 0,
      costMicroUsd: 0,
      latencyMs: null,
    };
  }

  const mode = resolveMode();
  const model = input.model || resolveModel(settings.textModel, "AI_TEXT_MODEL", DEFAULT_TEXT_MODEL);
  const timeoutMs = getTimeoutMs();
  const started = Date.now();

  if (mode === "simulated") {
    const text = simulatedCompletion(input.messages);
    const tokensIn = estimateTokens(input.messages.map((m) => m.content).join(" "));
    const tokensOut = estimateTokens(text);
    const latencyMs = Date.now() - started;
    await logAiUsage({
      userId: input.userId,
      feature: input.feature,
      conversationId: input.conversationId,
      provider: "simulated",
      model: "simulated-text",
      tokensIn,
      tokensOut,
      costMicroUsd: 0,
      latencyMs,
      status: "success",
      errorCode: null,
      requestId,
    });
    return {
      ok: true,
      // P4-T07 character smoothing on the simulator's own text too.
      text: smoothFaText(text),
      requestId,
      provider: "simulated",
      model: "simulated-text",
      mode,
      tokensIn,
      tokensOut,
      costMicroUsd: 0,
      latencyMs,
    };
  }

  // Live: primary → fallback → error. Never silently simulated.
  const chain = buildProviderChain();
  let lastCode = "AI_PROVIDER_ERROR";
  // P4-T05: the locked guardrail system prompt goes to EVERY provider
  // completion, so no call can escape the safety rules (spec 9.4).
  const providerMessages: ProviderMessage[] = [
    { role: "system", content: SYSTEM_PROMPT_FA },
    ...input.messages.map((m) => ({
      role: m.role,
      content: m.content,
    })),
  ];
  for (const provider of chain) {
    const baseUrl = resolveBaseUrl(settings, provider);
    try {
      const completion = await callProviderChat(provider, baseUrl, model, providerMessages, timeoutMs);
      const latencyMs = Date.now() - started;
      const costMicroUsd = computeCostMicroUsd(completion.usage.tokensIn, completion.usage.tokensOut, 0);
      await logAiUsage({
        userId: input.userId,
        feature: input.feature,
        conversationId: input.conversationId,
        provider: provider.name,
        model,
        tokensIn: completion.usage.tokensIn,
        tokensOut: completion.usage.tokensOut,
        costMicroUsd,
        latencyMs,
        status: "success",
        errorCode: null,
        requestId,
      });
      return {
        ok: true,
        // P4-T07: smooth provider text before it reaches any caller.
        text: smoothFaText(completion.text),
        requestId,
        provider: provider.name,
        model,
        mode,
        tokensIn: completion.usage.tokensIn,
        tokensOut: completion.usage.tokensOut,
        costMicroUsd,
        latencyMs,
      };
    } catch (e) {
      lastCode = (e as Error & { code?: string }).code ?? "AI_PROVIDER_ERROR";
    }
  }

  const latencyMs = Date.now() - started;
  await logAiUsage({
    userId: input.userId,
    feature: input.feature,
    conversationId: input.conversationId,
    provider: chain[0]?.name ?? "gateway",
    model,
    tokensIn: 0,
    tokensOut: 0,
    costMicroUsd: 0,
    latencyMs,
    status: "error",
    errorCode: lastCode,
    requestId,
  });
  return {
    ok: false,
    code: lastCode,
    messageFa: providerErrorMessage(lastCode),
    requestId,
    provider: chain[0]?.name ?? "gateway",
    model,
    mode,
    tokensIn: 0,
    tokensOut: 0,
    costMicroUsd: 0,
    latencyMs,
  };
}

/**
 * Image analysis through the gateway. The simulator NEVER pretends to see
 * the image: it returns `simulated: true` with no analysis, so callers can
 * never present a simulated result as a real one. Live mode sends the image
 * to the vision model and expects a JSON answer (parsed leniently).
 */
export async function analyzeImage(input: {
  userId: string;
  feature: string;
  imageBase64: string;
  mimeType: string;
  prompt: string;
  conversationId?: string | null;
}): Promise<AiImageResult> {
  const requestId = randomUUID();
  const settings = await getGatewaySettings();

  if (settings.killSwitchActive) {
    await logAiUsage({
      userId: input.userId,
      feature: input.feature,
      conversationId: input.conversationId,
      provider: "killed",
      model: "-",
      tokensIn: 0,
      tokensOut: 0,
      costMicroUsd: 0,
      latencyMs: null,
      status: "blocked_kill_switch",
      errorCode: "AI_DISABLED",
      requestId,
    });
    return {
      ok: false,
      code: "AI_DISABLED",
      messageFa: providerErrorMessage("AI_DISABLED"),
      requestId,
      provider: "killed",
      model: "-",
      mode: resolveMode(),
      tokensIn: 0,
      tokensOut: 0,
      costMicroUsd: 0,
      latencyMs: null,
    };
  }

  const cap = await checkDailyCap(input.userId);
  if (cap.blocked) {
    await logAiUsage({
      userId: input.userId,
      feature: input.feature,
      conversationId: input.conversationId,
      provider: resolveMode() === "live" ? "gateway" : "simulated",
      model: resolveModel(settings.imageModel, "AI_IMAGE_MODEL", DEFAULT_IMAGE_MODEL),
      tokensIn: 0,
      tokensOut: 0,
      costMicroUsd: 0,
      latencyMs: null,
      status: "blocked_limit",
      errorCode: "AI_LIMIT_EXCEEDED",
      requestId,
    });
    return {
      ok: false,
      code: "AI_LIMIT_EXCEEDED",
      messageFa: providerErrorMessage("AI_LIMIT_EXCEEDED"),
      requestId,
      provider: "gateway",
      model: "-",
      mode: resolveMode(),
      tokensIn: 0,
      tokensOut: 0,
      costMicroUsd: 0,
      latencyMs: null,
    };
  }

  const mode = resolveMode();
  const model = resolveModel(settings.imageModel, "AI_IMAGE_MODEL", DEFAULT_IMAGE_MODEL);
  const timeoutMs = getTimeoutMs();
  const started = Date.now();

  if (mode === "simulated") {
    const latencyMs = Date.now() - started;
    await logAiUsage({
      userId: input.userId,
      feature: input.feature,
      conversationId: input.conversationId,
      provider: "simulated",
      model: "simulated-image",
      tokensIn: estimateTokens(input.prompt),
      tokensOut: 0,
      costMicroUsd: 0,
      latencyMs,
      status: "success",
      errorCode: null,
      requestId,
    });
    return {
      ok: true,
      simulated: true,
      content: null,
      analysis: null,
      parsed: false,
      requestId,
      provider: "simulated",
      model: "simulated-image",
      mode,
      tokensIn: estimateTokens(input.prompt),
      tokensOut: 0,
      costMicroUsd: 0,
      latencyMs,
    };
  }

  const providerMessages: ProviderMessage[] = [
    {
      role: "user",
      content: [
        { type: "text", text: input.prompt },
        {
          type: "image_url",
          image_url: { url: `data:${input.mimeType};base64,${input.imageBase64}` },
        },
      ],
    },
  ];

  const chain = buildProviderChain();
  let lastCode = "AI_PROVIDER_ERROR";
  for (const provider of chain) {
    const baseUrl = resolveBaseUrl(settings, provider);
    try {
      const completion = await callProviderChat(provider, baseUrl, model, providerMessages, timeoutMs);
      const latencyMs = Date.now() - started;
      const costMicroUsd = computeCostMicroUsd(
        completion.usage.tokensIn,
        completion.usage.tokensOut,
        1,
      );
      let parsed = false;
      let analysis: unknown = null;
      const trimmed = completion.text.trim();
      const start = trimmed.indexOf("{");
      const end = trimmed.lastIndexOf("}");
      if (start !== -1 && end > start) {
        try {
          analysis = JSON.parse(trimmed.slice(start, end + 1));
          parsed = true;
        } catch {
          parsed = false;
        }
      }
      await logAiUsage({
        userId: input.userId,
        feature: input.feature,
        conversationId: input.conversationId,
        provider: provider.name,
        model,
        tokensIn: completion.usage.tokensIn,
        tokensOut: completion.usage.tokensOut,
        costMicroUsd,
        latencyMs,
        status: "success",
        errorCode: null,
        requestId,
      });
      return {
        ok: true,
        simulated: false,
        content: completion.text,
        analysis,
        parsed,
        requestId,
        provider: provider.name,
        model,
        mode,
        tokensIn: completion.usage.tokensIn,
        tokensOut: completion.usage.tokensOut,
        costMicroUsd,
        latencyMs,
      };
    } catch (e) {
      lastCode = (e as Error & { code?: string }).code ?? "AI_PROVIDER_ERROR";
    }
  }

  const latencyMs = Date.now() - started;
  await logAiUsage({
    userId: input.userId,
    feature: input.feature,
    conversationId: input.conversationId,
    provider: chain[0]?.name ?? "gateway",
    model,
    tokensIn: 0,
    tokensOut: 0,
    costMicroUsd: 0,
    latencyMs,
    status: "error",
    errorCode: lastCode,
    requestId,
  });
  return {
    ok: false,
    code: lastCode,
    messageFa: providerErrorMessage(lastCode),
    requestId,
    provider: chain[0]?.name ?? "gateway",
    model,
    mode,
    tokensIn: 0,
    tokensOut: 0,
    costMicroUsd: 0,
    latencyMs,
  };
}

/* -------------------------------------------------------- connection test */

/**
 * Admin connection probe: no user usage row is written (no user involved).
 * Reports the resolved mode and, in live mode, the latency of a minimal
 * request against the configured provider chain.
 */
export async function testConnection(): Promise<{
  ok: boolean;
  mode: AiMode;
  provider: string;
  latencyMs: number | null;
  messageFa: string;
}> {
  const settings = await getGatewaySettings();
  const mode = resolveMode();
  if (mode === "simulated") {
    return {
      ok: true,
      mode,
      provider: "simulated",
      latencyMs: null,
      messageFa: "گیت‌وی در حالت شبیه‌سازی است (کلید Provider برگردانده نشده). همه‌چیز بدون اتصال خارجی کار می‌کند.",
    };
  }
  const chain = buildProviderChain();
  const timeoutMs = getTimeoutMs();
  const started = Date.now();
  for (const provider of chain) {
    const baseUrl = resolveBaseUrl(settings, provider);
    try {
      const completion = await callProviderChat(
        provider,
        baseUrl,
        resolveModel(settings.textModel, "AI_TEXT_MODEL", DEFAULT_TEXT_MODEL),
        [{ role: "user", content: "ping" }],
        timeoutMs,
      );
      return {
        ok: true,
        mode,
        provider: provider.name,
        latencyMs: Date.now() - started,
        messageFa: `اتصال به Provider «${provider.name}» برقرار شد.`,
      };
    } catch (e) {
      const code = (e as Error & { code?: string }).code ?? "AI_PROVIDER_ERROR";
      const attempt = { ok: false, mode, provider: provider.name, latencyMs: Date.now() - started, messageFa: providerErrorMessage(code) };
      if (provider === chain[chain.length - 1]) return attempt;
    }
  }
  return {
    ok: false,
    mode,
    provider: chain[0]?.name ?? "gateway",
    latencyMs: Date.now() - started,
    messageFa: providerErrorMessage("AI_PROVIDER_ERROR"),
  };
}
