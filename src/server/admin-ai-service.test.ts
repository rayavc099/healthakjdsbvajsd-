/**
 * P6-T05 — admin AI management service against a real migrated SQLite DB.
 * Covers the provider/model catalog, the API Key Vault (masked + hashed,
 * plaintext shown once), per-plan spend caps, feature-level kill switches,
 * gateway settings, and the usage/cost report.
 */
import { beforeAll, describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "@/data/schema";
import { AdminInputError } from "@/server/admin-users-service";
import {
  adminTestAiConnection,
  createAdminAiApiKey,
  createAdminAiModel,
  createAdminAiProvider,
  deleteAdminAiApiKey,
  deleteAdminAiModel,
  getAdminAiProvider,
  getAdminAiSettings,
  getAdminAiUsageReport,
  listAdminAiFeatureSwitches,
  listAdminAiPlanLimits,
  listAdminAiProviders,
  maskSecret,
  rotateAdminAiApiKey,
  setAdminAiFeatureSwitch,
  setAdminAiKillSwitch,
  updateAdminAiModel,
  updateAdminAiProvider,
  updateAdminAiSettings,
  upsertAdminAiPlanLimit,
} from "@/server/admin-ai-service";
import { listAuditLogs } from "@/server/admin-audit";

const dbPath = path.join(os.tmpdir(), `health-p6t05-ai-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

let db: ReturnType<typeof drizzle<typeof schema>>;
let sqlite: Database.Database;

beforeAll(async () => {
  delete (globalThis as unknown as { __db?: unknown }).__db;
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });

  await db.insert(schema.users).values([
    { id: "admin-1", email: "a@example.com", status: "active" },
    { id: "u-x", email: "x@example.com", status: "active" },
    { id: "u-y", email: "y@example.com", status: "active" },
  ]);
  await db.insert(schema.subscriptionPlans).values([
    { id: "plan-free", key: "plan_free", nameFa: "رایگان", limitsJson: "{}", sortOrder: 1, isActive: true },
  ]);
});

async function newProvider(overrides: Record<string, unknown> = {}) {
  const key = (overrides.key as string) ?? `p${Date.now()}${Math.random().toString(36).slice(2, 8)}`;
  const res = await createAdminAiProvider(
    { key, nameFa: "اوپن‌ای‌آی", nameEn: "OpenAI", baseUrl: "https://api.openai.com/v1", needsApiKey: true },
    "admin-1",
  );
  return res.provider!;
}

describe("P6-T05 admin AI service", () => {
  it("maskSecret never reveals more than 4 leading/trailing chars", () => {
    expect(maskSecret("sk-abcdefghijklmnop")).toBe("sk-a…mnop");
    expect(maskSecret("short")).toBe("••••••••");
  });

  it("creates and lists providers with bound state", async () => {
    const provider = await newProvider({ key: "openai" });
    expect(provider.key).toBe("openai");
    expect(provider.needsApiKey).toBe(true);
    expect(provider.isActive).toBe(true);

    await setAdminAiSettingsFor("openai", "admin-1");
    const listed = await listAdminAiProviders();
    const found = listed.providers.find((p) => p.id === provider.id);
    expect(found?.isBound).toBe(true);
  });

  it("validates provider input", async () => {
    await expect(
      createAdminAiProvider({ key: "Bad Key", nameFa: "x", baseUrl: "https://x.com" }, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);
    await expect(
      createAdminAiProvider({ key: "ok_key", nameFa: "x", baseUrl: "not-a-url" }, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);
    await expect(
      createAdminAiProvider({ key: "openai", nameFa: "dup", baseUrl: "https://x.com" }, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);
    await expect(
      createAdminAiProvider({ key: "another", nameFa: "  ", baseUrl: "https://x.com" }, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);
  });

  it("updates a provider", async () => {
    const provider = await newProvider({ key: "provider2" });
    const res = await updateAdminAiProvider(
      provider.id,
      { nameFa: "اوپن‌ای‌آی تازه", nameEn: "OpenAI New", isActive: false },
      "admin-1",
    );
    expect(res!.provider!.nameFa).toBe("اوپن‌ای‌آی تازه");
    expect(res!.provider!.isActive).toBe(false);
  });

  it("creates, updates and deletes models", async () => {
    const provider = await newProvider({ key: "provider3" });
    const model = await createAdminAiModel(
      { providerId: provider.id, modelKey: "gpt-4o-mini", labelFa: "گپ ۴ او مینی", kind: "text", costPerMillionTokensMicroUsd: 150000 },
      "admin-1",
    );
    expect(model.modelId).toBeDefined();

    const res = await updateAdminAiModel(model.modelId, { labelFa: "نام جدید", costPerMillionTokensMicroUsd: 300000 }, "admin-1");
    expect(res!.modelId).toBe(model.modelId);

    const detail = await getAdminAiProvider(provider.id);
    const updated = detail!.models.find((m) => m.id === model.modelId)!;
    expect(updated.labelFa).toBe("نام جدید");
    expect(updated.costPerMillionTokensMicroUsd).toBe(300000);

    const del = await deleteAdminAiModel(model.modelId, "admin-1");
    expect(del!.ok).toBe(true);
    expect(await deleteAdminAiModel("nope", "admin-1")).toBeNull();
  });

  it("validates model input", async () => {
    const provider = await newProvider({ key: "provider4" });
    await expect(
      createAdminAiModel({ providerId: "nope", modelKey: "m", labelFa: "m", kind: "text" }, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);
    await expect(
      createAdminAiModel({ providerId: provider.id, modelKey: "m", labelFa: "m", kind: "audio" }, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);
    await expect(
      createAdminAiModel({ providerId: provider.id, modelKey: "m", labelFa: "m", kind: "text", costPerMillionTokensMicroUsd: -1 }, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);
  });

  it("vault stores masked + hashed keys and returns plaintext only once", async () => {
    const provider = await newProvider({ key: "provider5" });
    const created = await createAdminAiApiKey(
      { providerId: provider.id, labelFa: "کلید اصلی", apiKey: "sk-supersecret-value-1234" },
      "admin-1",
    );
    expect(created.plaintextShownOnce).toBe("sk-supersecret-value-1234");
    expect(created.maskedKey).toBe("sk-s…1234");
    expect(created.maskedKey).not.toContain("secret");

    const detail = await getAdminAiProvider(provider.id);
    const stored = detail!.keys.find((k) => k.id === created.keyId)!;
    expect(stored.maskedKey).toBe("sk-s…1234");
    expect(stored.maskedKey).not.toContain("secret-value");
    expect(JSON.stringify(detail)).not.toContain("sk-supersecret-value-1234");
  });

  it("validates vault key input", async () => {
    const provider = await newProvider({ key: "provider6" });
    await expect(
      createAdminAiApiKey({ providerId: "nope", labelFa: "x", apiKey: "sk-1234567890abcdef" }, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);
    await expect(
      createAdminAiApiKey({ providerId: provider.id, labelFa: "x", apiKey: "short" }, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);
    await expect(
      createAdminAiApiKey({ providerId: provider.id, labelFa: "x", apiKey: "" }, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);
  });

  it("rotates and deletes vault keys", async () => {
    const provider = await newProvider({ key: "provider7" });
    const created = await createAdminAiApiKey(
      { providerId: provider.id, labelFa: "کلید تغییر", apiKey: "sk-oldsecretvalue-abcd" },
      "admin-1",
    );
    const rotated = await rotateAdminAiApiKey(
      created.keyId,
      { apiKey: "sk-newsecretvalue-efgh" },
      "admin-1",
    );
    expect(rotated!.plaintextShownOnce).toBe("sk-newsecretvalue-efgh");
    expect(rotated!.maskedKey).toBe("sk-n…efgh");

    const del = await deleteAdminAiApiKey(created.keyId, "admin-1");
    expect(del!.ok).toBe(true);
    expect(await rotateAdminAiApiKey("nope", { apiKey: "sk-1234567890abcdef" }, "admin-1")).toBeNull();
  });

  it("upserts per-plan spend caps", async () => {
    const first = await upsertAdminAiPlanLimit("plan_premium", { dailyCostCapMicroUsd: 100000, monthlyCostCapMicroUsd: 1000000 }, "admin-1");
    expect(first.limit.planKey).toBe("plan_premium");
    expect(first.limit.dailyCostCapMicroUsd).toBe(100000);

    const second = await upsertAdminAiPlanLimit("plan_premium", { dailyCostCapMicroUsd: 250000 }, "admin-1");
    expect(second.limit.dailyCostCapMicroUsd).toBe(250000);
    expect(second.limit.monthlyCostCapMicroUsd).toBe(1000000);

    const listed = await listAdminAiPlanLimits();
    expect(listed.limits.find((l) => l.planKey === "plan_premium")?.dailyCostCapMicroUsd).toBe(250000);

    await expect(upsertAdminAiPlanLimit("bad-key", {}, "admin-1")).rejects.toBeInstanceOf(AdminInputError);
    await expect(upsertAdminAiPlanLimit("plan_pro", { dailyCostCapMicroUsd: -5 }, "admin-1")).rejects.toBeInstanceOf(AdminInputError);
  });

  it("toggles feature-level kill switches", async () => {
    const listed = await listAdminAiFeatureSwitches();
    expect(listed.switches.length).toBe(5);
    expect(listed.switches.find((s) => s.feature === "photo_analysis")?.enabled).toBe(true);

    const off = await setAdminAiFeatureSwitch("photo_analysis", false, "admin-1");
    expect(off.enabled).toBe(false);
    const after = await listAdminAiFeatureSwitches();
    expect(after.switches.find((s) => s.feature === "photo_analysis")?.enabled).toBe(false);

    await expect(setAdminAiFeatureSwitch("bogus_feature", false, "admin-1")).rejects.toBeInstanceOf(AdminInputError);
  });

  it("reads, updates gateway settings and toggles the global kill switch", async () => {
    const initial = await getAdminAiSettings();
    expect(initial.settings.killSwitchActive).toBe(false);

    const updated = await updateAdminAiSettings({ provider: "openai", textModel: "gpt-4o-mini", baseUrl: "https://api.openai.com/v1" }, "admin-1");
    expect(updated.status.provider).toBe("openai");

    const killed = await setAdminAiKillSwitch(true, "admin-1");
    expect(killed.killSwitchActive).toBe(true);
    const after = await getAdminAiSettings();
    expect(after.settings.killSwitchActive).toBe(true);
    const restored = await setAdminAiKillSwitch(false, "admin-1");
    expect(restored.killSwitchActive).toBe(false);
  });

  it("runs a connection test", async () => {
    const result = await adminTestAiConnection("admin-1");
    expect(result.ok).toBe(true);
    expect(["live", "simulated"]).toContain(result.mode);
  });

  it("produces a usage/cost report from ai_usage_logs", async () => {
    await db.insert(schema.aiUsageLogs).values([
      { id: "u1", userId: "u-x", feature: "chat", provider: "openai", model: "gpt-4o-mini", tokensIn: 10, tokensOut: 20, costMicroUsd: 500, latencyMs: 120, status: "success" },
      { id: "u2", userId: "u-x", feature: "photo_analysis", provider: "openai", model: "gpt-4o-mini", tokensIn: 5, tokensOut: 0, costMicroUsd: 100, latencyMs: 80, status: "error", errorCode: "rate_limited" },
      { id: "u3", userId: "u-y", feature: "chat", provider: "openai", model: "gpt-4o-mini", tokensIn: 0, tokensOut: 0, costMicroUsd: 0, status: "blocked_kill_switch" },
    ]);
    const report = await getAdminAiUsageReport({});
    expect(report.report.totalCalls).toBe(3);
    expect(report.report.successCalls).toBe(1);
    expect(report.report.errorCalls).toBe(1);
    expect(report.report.blockedCalls).toBe(1);
    expect(report.report.totalCostMicroUsd).toBe(600);

    const byFeature = await getAdminAiUsageReport({ feature: "chat" });
    expect(byFeature.report.totalCalls).toBe(2);
    const byStatus = await getAdminAiUsageReport({ status: "error" });
    expect(byStatus.report.errorCalls).toBe(1);
    const byProvider = await getAdminAiUsageReport({ provider: "nope" });
    expect(byProvider.report.totalCalls).toBe(0);
  });

  it("writes audit entries for every AI mutation", async () => {
    const logs = await listAuditLogs(["security.audit.view"], { limit: 300 });
    const actions = logs.map((l) => l.action);
    expect(actions).toContain("ai.provider_create");
    expect(actions).toContain("ai.provider_update");
    expect(actions).toContain("ai.model_create");
    expect(actions).toContain("ai.model_update");
    expect(actions).toContain("ai.model_delete");
    expect(actions).toContain("ai.key_create");
    expect(actions).toContain("ai.key_rotate");
    expect(actions).toContain("ai.key_delete");
    expect(actions).toContain("ai.plan_limit_create");
    expect(actions).toContain("ai.plan_limit_update");
    expect(actions).toContain("ai.feature_switch");
    expect(actions).toContain("ai.kill_switch");
    expect(actions).toContain("ai.connection_test");
  });
});

async function setAdminAiSettingsFor(provider: string, actor: string) {
  return updateAdminAiSettings({ provider }, actor);
}
