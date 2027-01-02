/**
 * P6-T07 — admin QC service against a real migrated SQLite DB.
 * Covers suspicious foods (flagged + estimated), untrustworthy AI
 * responses, payment/API errors, service status, test results and the
 * quick-stop toggles.
 */
import { beforeAll, describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "@/data/schema";
import { AdminInputError } from "@/server/admin-users-service";
import {
  getQcServiceStatus,
  getQcTestResults,
  listQcAiResponses,
  listQcPaymentErrors,
  listQcSuspiciousFoods,
  setQcCapabilityQuickStop,
  setQcGlobalQuickStop,
} from "@/server/admin-qc-service";

const dbPath = path.join(os.tmpdir(), `health-p6t07-qc-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

let db: ReturnType<typeof drizzle<typeof schema>>;

beforeAll(async () => {
  delete (globalThis as unknown as { __db?: unknown }).__db;
  const sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  await db.insert(schema.users).values([
    { id: "admin-1", email: "a@example.com", status: "active" },
    { id: "u-1", email: "u1@example.com", status: "active" },
  ]);
  await db.insert(schema.subscriptionPlans).values([
    { id: "plan-free", key: "plan_free", nameFa: "رایگان", limitsJson: "{}", sortOrder: 1, isActive: true },
  ]);
  // ai_gateway_settings singleton (migration 0009 already seeds it)
  await db
    .update(schema.aiGatewaySettings)
    .set({ killSwitchActive: false, provider: "openai", textModel: "gpt-4o-mini", imageModel: "dall-e", baseUrl: "https://api.openai.com/v1" })
    .where(eq(schema.aiGatewaySettings.id, "global"));
  // feature switches default enabled
  await db.insert(schema.aiFeatureSwitches).values([
    { id: "sw-chat", feature: "chat", enabled: true },
    { id: "sw-photo", feature: "photo_analysis", enabled: true },
    { id: "sw-meal", feature: "meal_plan", enabled: true },
    { id: "sw-workout", feature: "workout_plan", enabled: true },
    { id: "sw-voice", feature: "voice_parse", enabled: true },
  ]);
  // a reference food (estimated) + a flagged audit entry
  await db.insert(schema.foodItems).values({
    id: "food-1", nameFa: "غذا مشکوک", category: "prepared", ownerUserId: null, visibility: "reference", verificationStatus: "estimated",
  });
  await db.insert(schema.auditLogs).values({
    id: "audit-flag", actorUserId: "admin-1", actorRoleKey: "super_admin", action: "food.flag", entityType: "food", entityId: "food-1", afterJson: JSON.stringify({ reason: "مقادیر مغذی مشکوک" }),
  });
  // an errored AI usage log and a failed payment
  await db.insert(schema.aiUsageLogs).values({
    id: "ai-err", userId: "u-1", feature: "chat", provider: "openai", model: "gpt-4o-mini", tokensIn: 1, tokensOut: 1, costMicroUsd: 10, latencyMs: 120, status: "error", errorCode: "rate_limited",
  });
  await db.insert(schema.subscriptions).values({
    id: "sub-1", userId: "u-1", planId: "plan-free", status: "active", currentPeriodEnd: new Date(Date.now() + 86_400_000),
  });
  await db.insert(schema.payments).values({
    id: "pay-1", userId: "u-1", subscriptionId: "sub-1", gateway: "zarinpal", amountToman: 100_000, status: "failed",
  });
});

describe("P6-T07 admin QC", () => {
  it("lists suspicious foods from flags and estimated verification", async () => {
    const { flagged, estimated } = await listQcSuspiciousFoods();
    expect(flagged.some((f) => f.id === "food-1")).toBe(true);
    const flagged1 = flagged.find((f) => f.id === "food-1")!;
    expect(flagged1.flagReason).toBeTypeOf("object");
    expect((flagged1.flagReason as { reason: string }).reason).toBe("مقادیر مغذی مشکوک");
    expect(estimated.some((f) => f.id === "food-1")).toBe(true);
  });

  it("lists untrustworthy AI responses with error details", async () => {
    const { responses } = await listQcAiResponses();
    expect(responses.length).toBe(1);
    expect(responses[0].id).toBe("ai-err");
    expect(responses[0].errorCode).toBe("rate_limited");
    const byFeature = await listQcAiResponses({ feature: "photo_analysis" });
    expect(byFeature.responses.length).toBe(0);
  });

  it("lists payment and API errors", async () => {
    const { failedPayments, apiErrors } = await listQcPaymentErrors();
    expect(failedPayments.some((p) => p.id === "pay-1")).toBe(true);
    expect(failedPayments[0].gateway).toBe("zarinpal");
    expect(apiErrors.some((e) => e.feature === "chat" && e.errorCode === "rate_limited")).toBe(true);
    expect(apiErrors[0].count).toBe(1);
  });

  it("reports service status from gateway and usage logs", async () => {
    const { status } = await getQcServiceStatus();
    expect(status.gateway.killSwitchActive).toBe(false);
    expect(status.gateway.provider).toBe("openai");
    expect(status.featureSwitches).toHaveLength(5);
    expect(status.ai24h.total).toBe(1);
    expect(status.ai24h.errors).toBe(1);
    expect(status.ai24h.errorRate).toBe(100);
  });

  it("produces automated test results", async () => {
    const result = await getQcTestResults();
    expect(result.total).toBe(5);
    // gateway configured, kill switch off, switches on, usage logged, failed payment present
    expect(result.results.find((r) => r.name === "تنظیمات گیت‌وی AI")!.passed).toBe(true);
    expect(result.results.find((r) => r.name === "Kill Switch کلی خاموش")!.passed).toBe(true);
    expect(result.results.find((r) => r.name === "سویچ‌های قابلیتی فعال")!.passed).toBe(true);
    expect(result.results.find((r) => r.name === "فراخوان‌های AI ضبط‌شده")!.passed).toBe(true);
    expect(result.results.find((r) => r.name === "پرداخت‌های ناموفق (۷ روز)")!.passed).toBe(false);
  });

  it("quick-stops a capability and the whole gateway", async () => {
    const stopped = await setQcCapabilityQuickStop("photo_analysis", true, "admin-1");
    expect(stopped.enabled).toBe(false);
    const statusAfter = (await getQcServiceStatus()).status;
    expect(statusAfter.featureSwitches.find((f) => f.feature === "photo_analysis")!.enabled).toBe(false);

    await expect(setQcCapabilityQuickStop("bogus", true, "admin-1")).rejects.toBeInstanceOf(AdminInputError);

    const global = await setQcGlobalQuickStop(true, "admin-1");
    expect(global.killSwitchActive).toBe(true);
    const statusGlobal = (await getQcServiceStatus()).status;
    expect(statusGlobal.gateway.killSwitchActive).toBe(true);
  });
});
