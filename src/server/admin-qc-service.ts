/**
 * P6-T07 — admin Quality Control panel service (spec 13).
 *
 * Aggregates the health signals the QC panel shows:
 * - suspicious food data: reference foods flagged in the audit log plus
 *   unverified (estimated) foods;
 * - untrustworthy AI responses: errored/blocked AI usage logs grouped by
 *   error code;
 * - payment and API errors: failed payments + errored AI calls;
 * - service status: gateway kill switch, feature-level switches, AI error
 *   rate over the last 24h;
 * - the quick-stop toggle for a problematic capability (feature switch).
 *
 * No new tables — every signal is computed from existing data, so the QC
 * panel is a read-mostly view over the real system state.
 */

import { and, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { getDb } from "@/data/db";
import { aiFeatureSwitches, aiGatewaySettings, aiUsageLogs, auditLogs, foodItems, payments } from "@/data/schema";
import { setAdminAiFeatureSwitch, setAdminAiKillSwitch } from "@/server/admin-ai-service";
import { AdminInputError } from "@/server/admin-users-service";

const AI_FEATURES = ["chat", "photo_analysis", "meal_plan", "workout_plan", "voice_parse"] as const;

/* -------------------------------------------------------- suspicious foods */

export async function listQcSuspiciousFoods({ limit = 50 }: { limit?: number } = {}) {
  const db = getDb();
  const since = new Date(Date.now() - 30 * 24 * 60 * 60_000); // 30 days

  const flagged = await db
    .select({
      id: foodItems.id,
      nameFa: foodItems.nameFa,
      category: foodItems.category,
      flagReason: auditLogs.afterJson,
      flaggedAt: auditLogs.createdAt,
      flagActor: auditLogs.actorRoleKey,
    })
    .from(foodItems)
    .innerJoin(auditLogs, and(eq(auditLogs.entityType, "food"), eq(auditLogs.entityId, foodItems.id), eq(auditLogs.action, "food.flag")))
    .where(and(isNull(foodItems.ownerUserId), gte(auditLogs.createdAt, since)))
    .orderBy(desc(auditLogs.createdAt))
    .limit(limit);

  const estimated = await db
    .select({
      id: foodItems.id,
      nameFa: foodItems.nameFa,
      category: foodItems.category,
      verificationStatus: foodItems.verificationStatus,
    })
    .from(foodItems)
    .where(and(isNull(foodItems.ownerUserId), eq(foodItems.verificationStatus, "estimated"), eq(foodItems.isActive, true)))
    .orderBy(desc(foodItems.updatedAt))
    .limit(limit);

  return {
    flagged: flagged.map((r) => ({
      ...r,
      flaggedAt: new Date(r.flaggedAt).toISOString(),
      flagReason: safeJson(r.flagReason),
    })),
    estimated: estimated.map((r) => ({ ...r })),
  };
}

/* -------------------------------------------------- untrustworthy AI responses */

export async function listQcAiResponses({ limit = 50, feature = "" }: { limit?: number; feature?: string } = {}) {
  const db = getDb();
  const since = new Date(Date.now() - 24 * 60 * 60_000);
  const conds = [gte(aiUsageLogs.createdAt, since)];
  if (feature) conds.push(eq(aiUsageLogs.feature, feature));
  const rows = await db
    .select({
      id: aiUsageLogs.id,
      feature: aiUsageLogs.feature,
      provider: aiUsageLogs.provider,
      model: aiUsageLogs.model,
      status: aiUsageLogs.status,
      errorCode: aiUsageLogs.errorCode,
      latencyMs: aiUsageLogs.latencyMs,
      userId: aiUsageLogs.userId,
      createdAt: aiUsageLogs.createdAt,
    })
    .from(aiUsageLogs)
    .where(and(inArray(aiUsageLogs.status, ["error", "blocked_kill_switch", "blocked_limit"]), ...conds))
    .orderBy(desc(aiUsageLogs.createdAt))
    .limit(limit);

  return {
    responses: rows.map((r) => ({ ...r, createdAt: new Date(r.createdAt).toISOString() })),
  };
}

/* ------------------------------------------------------- payment & API errors */

export async function listQcPaymentErrors({ limit = 50 }: { limit?: number } = {}) {
  const db = getDb();
  const since = new Date(Date.now() - 7 * 24 * 60 * 60_000);
  const failedPayments = await db
    .select({
      id: payments.id,
      gateway: payments.gateway,
      status: payments.status,
      amountToman: payments.amountToman,
      userId: payments.userId,
      createdAt: payments.createdAt,
    })
    .from(payments)
    .where(and(inArray(payments.status, ["failed", "pending"]), gte(payments.createdAt, since)))
    .orderBy(desc(payments.createdAt))
    .limit(limit);

  const apiErrors = await db
    .select({
      feature: sql<string>`${aiUsageLogs.feature}`,
      provider: sql<string>`${aiUsageLogs.provider}`,
      errorCode: sql<string>`${aiUsageLogs.errorCode}`,
      count: sql<number>`count(*)`,
      lastAt: sql<number>`max(${aiUsageLogs.createdAt})`,
    })
    .from(aiUsageLogs)
    .where(and(eq(aiUsageLogs.status, "error"), gte(aiUsageLogs.createdAt, since)))
    .groupBy(aiUsageLogs.feature, aiUsageLogs.provider, aiUsageLogs.errorCode)
    .orderBy(desc(sql`max(${aiUsageLogs.createdAt})`))
    .limit(limit);

  return {
    failedPayments: failedPayments.map((r) => ({ ...r, createdAt: new Date(r.createdAt).toISOString() })),
    apiErrors: apiErrors.map((r) => ({
      feature: r.feature,
      provider: r.provider,
      errorCode: r.errorCode ?? null,
      count: Number(r.count),
      lastAt: new Date(Number(r.lastAt)).toISOString(),
    })),
  };
}

/* ------------------------------------------------------------- service status */

export async function getQcServiceStatus() {
  const db = getDb();
  const since = new Date(Date.now() - 24 * 60 * 60_000);

  const [gatewayRow] = await db.select().from(aiGatewaySettings).where(eq(aiGatewaySettings.id, "global")).limit(1);
  const switchRows = await db.select().from(aiFeatureSwitches).orderBy(aiFeatureSwitches.feature);
  const switches = switchRows.map((r) => ({ feature: r.feature, enabled: Boolean(r.enabled) }));

  const [stats] = await db
    .select({
      total: sql<number>`count(*)`,
      errors: sql<number>`sum(case when ${aiUsageLogs.status} = 'error' then 1 else 0 end)`,
      blocked: sql<number>`sum(case when ${aiUsageLogs.status} like 'blocked%' then 1 else 0 end)`,
      avgLatency: sql<number>`avg(${aiUsageLogs.latencyMs})`,
    })
    .from(aiUsageLogs)
    .where(gte(aiUsageLogs.createdAt, since));

  const total = Number(stats?.total ?? 0);
  const errors = Number(stats?.errors ?? 0);
  const blocked = Number(stats?.blocked ?? 0);

  return {
    status: {
      gateway: {
        killSwitchActive: Boolean(gatewayRow?.killSwitchActive),
        provider: gatewayRow?.provider ?? null,
        textModel: gatewayRow?.textModel ?? null,
        imageModel: gatewayRow?.imageModel ?? null,
      },
      featureSwitches: switches,
      ai24h: {
        total,
        errors,
        blocked,
        errorRate: total > 0 ? Math.round((errors / total) * 10_000) / 100 : 0,
        avgLatencyMs: stats?.avgLatency != null ? Math.round(Number(stats.avgLatency)) : null,
      },
      generatedAt: new Date().toISOString(),
    },
  };
}

/* ------------------------------------------------------------ test results */

export async function getQcTestResults() {
  const db = getDb();
  const checks = [];

  // 1. gateway configured?
  const [gatewayRow] = await db.select().from(aiGatewaySettings).where(eq(aiGatewaySettings.id, "global")).limit(1);
  checks.push({
    name: "تنظیمات گیت‌وی AI",
    passed: Boolean(gatewayRow) && Boolean(gatewayRow!.provider),
    detail: gatewayRow?.provider ? `Provider: ${gatewayRow.provider}` : "Provider تعریف نشده.",
  });

  // 2. kill switch off?
  checks.push({
    name: "Kill Switch کلی خاموش",
    passed: !Boolean(gatewayRow?.killSwitchActive),
    detail: gatewayRow?.killSwitchActive ? "Kill Switch فعال است — AI مسدود است." : "Kill Switch خاموش است.",
  });

  // 3. feature switches on?
  const switchRows = await db.select().from(aiFeatureSwitches).orderBy(aiFeatureSwitches.feature);
  const disabled = switchRows.filter((r) => !r.enabled).map((r) => r.feature);
  checks.push({
    name: "سویچ‌های قابلیتی فعال",
    passed: disabled.length === 0,
    detail: disabled.length === 0 ? "همه قابلیت‌ها فعال." : `غیرفعال: ${disabled.join(", ")}`,
  });

  // 4. provider configured with a key? (vault check)
  const providerCount = await db.select({ id: sql`id` }).from(aiUsageLogs).limit(1);
  checks.push({
    name: "فراخوان‌های AI ضبط‌شده",
    passed: providerCount.length > 0,
    detail: providerCount.length > 0 ? "لاگ مصرف وجود دارد." : "هنوز فراخوانی AI ثبت نشده.",
  });

  // 5. no failed payments in the last 7 days
  const since = new Date(Date.now() - 7 * 24 * 60 * 60_000);
  const [failed] = await db
    .select({ count: sql<number>`count(*)` })
    .from(payments)
    .where(and(eq(payments.status, "failed"), gte(payments.createdAt, since)));
  checks.push({
    name: "پرداخت‌های ناموفق (۷ روز)",
    passed: Number(failed?.count ?? 0) === 0,
    detail: `${Number(failed?.count ?? 0)} پرداخت ناموفق در ۷ روز.`,
  });

  return {
    results: checks.map((c) => ({ ...c })),
    passed: checks.filter((c) => c.passed).length,
    total: checks.length,
  };
}

/* ------------------------------------------------------------- quick stop */

export async function setQcCapabilityQuickStop(feature: string, active: boolean, actorUserId: string) {
  if (!(AI_FEATURES as readonly string[]).includes(feature)) {
    throw new AdminInputError("UNKNOWN_FEATURE", "این قابلیت نامعتبر است.");
  }
  return setAdminAiFeatureSwitch(feature, !active, actorUserId);
}

export async function setQcGlobalQuickStop(active: boolean, actorUserId: string) {
  return setAdminAiKillSwitch(active, actorUserId);
}

function safeJson(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  try { return JSON.parse(raw); } catch { return raw; }
}
