/**
 * Admin AI management service (P6-T05, spec 13).
 *
 * Providers and the model catalog, the server-side API Key Vault (keys are
 * stored masked + hashed; the plaintext is never persisted or returned),
 * per-plan AI spend caps, feature-level kill switches, gateway settings
 * (global kill switch, active models) and connection testing. Usage logs
 * and the cost/error report read from the existing ai_usage_logs table.
 * Every mutation is audited.
 */

import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, like, or, sql } from "drizzle-orm";
import { getDb } from "@/data/db";
import {
  aiApiKeys,
  aiFeatureSwitches,
  aiGatewaySettings,
  aiModels,
  aiPlanLimits,
  aiProviders,
  aiUsageLogs,
} from "@/data/schema";
import { writeAudit } from "@/server/admin-audit";
import { AdminInputError } from "@/server/admin-users-service";
import { getGatewaySettings, setKillSwitch, testConnection, updateGatewayConfig } from "@/server/ai-gateway";

export const AI_FEATURES = ["chat", "photo_analysis", "meal_plan", "workout_plan", "voice_parse"] as const;
export const AI_MODEL_KINDS = ["text", "image"] as const;

/** Mask a secret: first 4 + "…" + last 4 (short secrets stay fully masked). */
export function maskSecret(secret: string): string {
  if (secret.length <= 8) return "••••••••";
  return `${secret.slice(0, 4)}…${secret.slice(-4)}`;
}

function hashSecret(secret: string): string {
  return createHash("sha256").update(secret.trim()).digest("hex");
}

function validateProviderKey(key: string) {
  if (!/^[a-z][a-z0-9_]*$/.test(key)) {
    throw new AdminInputError("INVALID_PROVIDER_KEY", "کلید Provider فقط حرف کوچک انگلیسی، عدد و زیرخط مجاز است.");
  }
}

/* -------------------------------------------------------------- providers */

export async function listAdminAiProviders() {
  const db = getDb();
  const providers = await db
    .select({
      id: aiProviders.id,
      key: aiProviders.key,
      nameFa: aiProviders.nameFa,
      nameEn: aiProviders.nameEn,
      baseUrl: aiProviders.baseUrl,
      needsApiKey: aiProviders.needsApiKey,
      isActive: aiProviders.isActive,
      modelCount: sql<number>`(SELECT count(*) FROM ${aiModels} WHERE ${aiModels.providerId} = ${aiProviders.id})`,
      keyCount: sql<number>`(SELECT count(*) FROM ${aiApiKeys} WHERE ${aiApiKeys.providerId} = ${aiProviders.id})`,
      createdAt: aiProviders.createdAt,
    })
    .from(aiProviders)
    .orderBy(desc(aiProviders.nameFa));

  const gateway = await getGatewaySettings();
  return {
    providers: providers.map((p) => ({
      ...p,
      needsApiKey: Boolean(p.needsApiKey),
      isActive: Boolean(p.isActive),
      isBound: gateway.provider === p.key,
      createdAt: new Date(p.createdAt).toISOString(),
    })),
  };
}

export async function getAdminAiProvider(providerId: string) {
  const db = getDb();
  const [provider] = await db.select().from(aiProviders).where(eq(aiProviders.id, providerId)).limit(1);
  if (!provider) return null;
  const models = await db
    .select({
      id: aiModels.id,
      modelKey: aiModels.modelKey,
      labelFa: aiModels.labelFa,
      kind: aiModels.kind,
      costPerMillionTokensMicroUsd: aiModels.costPerMillionTokensMicroUsd,
      isActive: aiModels.isActive,
    })
    .from(aiModels)
    .where(eq(aiModels.providerId, providerId))
    .orderBy(desc(aiModels.modelKey));
  const keys = await db
    .select({
      id: aiApiKeys.id,
      labelFa: aiApiKeys.labelFa,
      maskedKey: aiApiKeys.maskedKey,
      isActive: aiApiKeys.isActive,
      createdBy: aiApiKeys.createdBy,
      rotatedAt: aiApiKeys.rotatedAt,
    })
    .from(aiApiKeys)
    .where(eq(aiApiKeys.providerId, providerId))
    .orderBy(desc(aiApiKeys.rotatedAt));
  return {
    ...provider,
    needsApiKey: Boolean(provider.needsApiKey),
    isActive: Boolean(provider.isActive),
    models: models.map((m) => ({ ...m, isActive: Boolean(m.isActive) })),
    keys: keys.map((k) => ({ ...k, isActive: Boolean(k.isActive), rotatedAt: new Date(k.rotatedAt).toISOString() })),
    createdAt: new Date(provider.createdAt).toISOString(),
  };
}

export async function createAdminAiProvider(
  input: { key: string; nameFa: string; nameEn?: string | null; baseUrl: string; needsApiKey?: boolean; isActive?: boolean },
  actorUserId: string,
) {
  const db = getDb();
  const key = input.key?.trim();
  const nameFa = input.nameFa?.trim();
  if (!key || !nameFa) throw new AdminInputError("VALIDATION_ERROR", "کلید و نام فارسی Provider الزامی هستند.");
  validateProviderKey(key);
  const baseUrl = input.baseUrl?.trim();
  if (!baseUrl || !/^https?:\/\/.+/i.test(baseUrl)) {
    throw new AdminInputError("INVALID_BASE_URL", "آدرس پایه باید با http(s):// شروع شود.");
  }
  const [existing] = await db.select({ id: aiProviders.id }).from(aiProviders).where(eq(aiProviders.key, key)).limit(1);
  if (existing) throw new AdminInputError("PROVIDER_EXISTS", "Provider با این کلید قبلاً وجود دارد.");

  const [provider] = await db
    .insert(aiProviders)
    .values({
      id: randomUUID(),
      key,
      nameFa,
      nameEn: input.nameEn?.trim() || null,
      baseUrl,
      needsApiKey: input.needsApiKey ?? true,
      isActive: input.isActive ?? true,
    })
    .returning();

  await writeAudit({
    actorUserId,
    action: "ai.provider_create",
    entityType: "ai_provider",
    entityId: provider.id,
    afterJson: { key, nameFa, baseUrl },
  });

  return { ok: true, provider: await getAdminAiProvider(provider.id) };
}

export async function updateAdminAiProvider(
  providerId: string,
  input: { key?: string; nameFa?: string; nameEn?: string | null; baseUrl?: string; needsApiKey?: boolean; isActive?: boolean },
  actorUserId: string,
) {
  const db = getDb();
  const [provider] = await db.select().from(aiProviders).where(eq(aiProviders.id, providerId)).limit(1);
  if (!provider) return null;

  const patch: Record<string, unknown> = { updatedAt: new Date() };
  const before: Record<string, unknown> = {};
  if (input.key !== undefined) {
    validateProviderKey(input.key.trim());
    const [dup] = await db.select({ id: aiProviders.id }).from(aiProviders).where(eq(aiProviders.key, input.key.trim())).limit(1);
    if (dup && dup.id !== providerId) throw new AdminInputError("PROVIDER_EXISTS", "این کلید قبلاً در use شده است.");
    before.key = provider.key;
    patch.key = input.key.trim();
  }
  if (input.nameFa !== undefined) {
    const nameFa = input.nameFa.trim();
    if (!nameFa) throw new AdminInputError("VALIDATION_ERROR", "نام فارسی الزامی است.");
    before.nameFa = provider.nameFa;
    patch.nameFa = nameFa;
  }
  if (input.nameEn !== undefined) {
    before.nameEn = provider.nameEn;
    patch.nameEn = input.nameEn?.trim() || null;
  }
  if (input.baseUrl !== undefined) {
    if (!input.baseUrl.trim() || !/^https?:\/\/.+/i.test(input.baseUrl.trim())) {
      throw new AdminInputError("INVALID_BASE_URL", "آدرس پایه باید با http(s):// شروع شود.");
    }
    before.baseUrl = provider.baseUrl;
    patch.baseUrl = input.baseUrl.trim();
  }
  if (input.needsApiKey !== undefined) {
    before.needsApiKey = provider.needsApiKey;
    patch.needsApiKey = input.needsApiKey;
  }
  if (input.isActive !== undefined) {
    before.isActive = provider.isActive;
    patch.isActive = input.isActive;
  }

  await db.update(aiProviders).set(patch).where(eq(aiProviders.id, providerId));
  await writeAudit({
    actorUserId,
    action: "ai.provider_update",
    entityType: "ai_provider",
    entityId: providerId,
    beforeJson: before,
    afterJson: patch,
  });
  return { ok: true, provider: await getAdminAiProvider(providerId) };
}

/* ----------------------------------------------------------------- models */

export async function createAdminAiModel(
  input: {
    providerId: string;
    modelKey: string;
    labelFa: string;
    kind: string;
    costPerMillionTokensMicroUsd?: number;
    isActive?: boolean;
  },
  actorUserId: string,
) {
  const db = getDb();
  const [provider] = await db.select({ id: aiProviders.id }).from(aiProviders).where(eq(aiProviders.id, input.providerId)).limit(1);
  if (!provider) throw new AdminInputError("PROVIDER_NOT_FOUND", "Provider یافت نشد.");
  const modelKey = input.modelKey?.trim();
  const labelFa = input.labelFa?.trim();
  if (!modelKey || !labelFa) throw new AdminInputError("VALIDATION_ERROR", "کلید و نام مدل الزامی هستند.");
  if (!(AI_MODEL_KINDS as readonly string[]).includes(input.kind)) {
    throw new AdminInputError("INVALID_MODEL_KIND", "نوع مدل باید text یا image باشد.");
  }
  const cost = input.costPerMillionTokensMicroUsd ?? 0;
  if (!Number.isFinite(cost) || cost < 0) {
    throw new AdminInputError("INVALID_COST", "هزینه باید عدد غیرمنفی باشد.");
  }
  const [dup] = await db
    .select({ id: aiModels.id })
    .from(aiModels)
    .where(and(eq(aiModels.providerId, input.providerId), eq(aiModels.modelKey, modelKey)))
    .limit(1);
  if (dup) throw new AdminInputError("MODEL_EXISTS", "این مدل برای Provider تکراری است.");

  const [model] = await db
    .insert(aiModels)
    .values({
      id: randomUUID(),
      providerId: input.providerId,
      modelKey,
      labelFa,
      kind: input.kind,
      costPerMillionTokensMicroUsd: Math.round(cost),
      isActive: input.isActive ?? true,
    })
    .returning();

  await writeAudit({
    actorUserId,
    action: "ai.model_create",
    entityType: "ai_model",
    entityId: model.id,
    afterJson: { providerId: input.providerId, modelKey, kind: input.kind, cost: Math.round(cost) },
  });

  return { ok: true, modelId: model.id };
}

export async function updateAdminAiModel(
  modelId: string,
  input: { labelFa?: string; kind?: string; costPerMillionTokensMicroUsd?: number; isActive?: boolean },
  actorUserId: string,
) {
  const db = getDb();
  const [model] = await db.select().from(aiModels).where(eq(aiModels.id, modelId)).limit(1);
  if (!model) return null;

  const patch: Record<string, unknown> = { updatedAt: new Date() };
  const before: Record<string, unknown> = {};
  if (input.labelFa !== undefined) {
    const labelFa = input.labelFa.trim();
    if (!labelFa) throw new AdminInputError("VALIDATION_ERROR", "نام مدل الزامی است.");
    before.labelFa = model.labelFa;
    patch.labelFa = labelFa;
  }
  if (input.kind !== undefined) {
    if (!(AI_MODEL_KINDS as readonly string[]).includes(input.kind)) {
      throw new AdminInputError("INVALID_MODEL_KIND", "نوع مدل نامعتبر است.");
    }
    before.kind = model.kind;
    patch.kind = input.kind;
  }
  if (input.costPerMillionTokensMicroUsd !== undefined) {
    if (!Number.isFinite(input.costPerMillionTokensMicroUsd) || input.costPerMillionTokensMicroUsd < 0) {
      throw new AdminInputError("INVALID_COST", "هزینه باید عدد غیرمنفی باشد.");
    }
    before.costPerMillionTokensMicroUsd = model.costPerMillionTokensMicroUsd;
    patch.costPerMillionTokensMicroUsd = Math.round(input.costPerMillionTokensMicroUsd);
  }
  if (input.isActive !== undefined) {
    before.isActive = model.isActive;
    patch.isActive = input.isActive;
  }

  await db.update(aiModels).set(patch).where(eq(aiModels.id, modelId));
  await writeAudit({
    actorUserId,
    action: "ai.model_update",
    entityType: "ai_model",
    entityId: modelId,
    beforeJson: before,
    afterJson: patch,
  });
  return { ok: true, modelId };
}

export async function deleteAdminAiModel(modelId: string, actorUserId: string) {
  const db = getDb();
  const [model] = await db.select({ id: aiModels.id, modelKey: aiModels.modelKey }).from(aiModels).where(eq(aiModels.id, modelId)).limit(1);
  if (!model) return null;
  await db.delete(aiModels).where(eq(aiModels.id, modelId));
  await writeAudit({
    actorUserId,
    action: "ai.model_delete",
    entityType: "ai_model",
    entityId: modelId,
    beforeJson: { modelKey: model.modelKey },
  });
  return { ok: true };
}

/* ----------------------------------------------------------------- keys */

/**
 * Create or rotate an API key. The plaintext is hashed and the masked form
 * stored; the full key is NEVER persisted and only returned ONCE here for
 * the admin to copy — the vault itself never renders it again.
 */
export async function createAdminAiApiKey(
  input: { providerId: string; labelFa: string; apiKey: string },
  actorUserId: string,
) {
  const db = getDb();
  const [provider] = await db.select({ id: aiProviders.id, key: aiProviders.key, nameFa: aiProviders.nameFa, needsApiKey: aiProviders.needsApiKey }).from(aiProviders).where(eq(aiProviders.id, input.providerId)).limit(1);
  if (!provider) throw new AdminInputError("PROVIDER_NOT_FOUND", "Provider یافت نشد.");
  if (!provider.needsApiKey) throw new AdminInputError("PROVIDER_HAS_NO_KEY", "این Provider نیازمند کلید API نیست.");
  const labelFa = input.labelFa?.trim();
  const secret = input.apiKey?.trim();
  if (!labelFa) throw new AdminInputError("VALIDATION_ERROR", "عنوان کلید الزامی است.");
  if (!secret) throw new AdminInputError("KEY_REQUIRED", "کلید API الزامی است.");
  if (secret.length < 8) throw new AdminInputError("KEY_TOO_SHORT", "کلید API باید حداقل ۸ نویسه باشد.");

  const [key] = await db
    .insert(aiApiKeys)
    .values({
      id: randomUUID(),
      providerId: input.providerId,
      labelFa,
      maskedKey: maskSecret(secret),
      keyHash: hashSecret(secret),
      isActive: true,
      createdBy: actorUserId,
      rotatedAt: new Date(),
    })
    .returning();

  await writeAudit({
    actorUserId,
    action: "ai.key_create",
    entityType: "ai_api_key",
    entityId: key.id,
    afterJson: { providerId: input.providerId, labelFa, maskedKey: key.maskedKey },
  });

  return { ok: true, keyId: key.id, maskedKey: key.maskedKey, plaintextShownOnce: secret };
}

export async function rotateAdminAiApiKey(keyId: string, input: { apiKey: string }, actorUserId: string) {
  const db = getDb();
  const [key] = await db.select({ id: aiApiKeys.id, labelFa: aiApiKeys.labelFa }).from(aiApiKeys).where(eq(aiApiKeys.id, keyId)).limit(1);
  if (!key) return null;
  const secret = input.apiKey?.trim();
  if (!secret) throw new AdminInputError("KEY_REQUIRED", "کلید API الزامی است.");
  if (secret.length < 8) throw new AdminInputError("KEY_TOO_SHORT", "کلید API باید حداقل ۸ نویسه باشد.");

  await db
    .update(aiApiKeys)
    .set({ maskedKey: maskSecret(secret), keyHash: hashSecret(secret), isActive: true, rotatedAt: new Date() })
    .where(eq(aiApiKeys.id, keyId));

  await writeAudit({
    actorUserId,
    action: "ai.key_rotate",
    entityType: "ai_api_key",
    entityId: keyId,
    afterJson: { labelFa: key.labelFa },
  });

  return { ok: true, keyId, maskedKey: maskSecret(secret), plaintextShownOnce: secret };
}

export async function deleteAdminAiApiKey(keyId: string, actorUserId: string) {
  const db = getDb();
  const [key] = await db.select({ id: aiApiKeys.id, labelFa: aiApiKeys.labelFa }).from(aiApiKeys).where(eq(aiApiKeys.id, keyId)).limit(1);
  if (!key) return null;
  await db.delete(aiApiKeys).where(eq(aiApiKeys.id, keyId));
  await writeAudit({
    actorUserId,
    action: "ai.key_delete",
    entityType: "ai_api_key",
    entityId: keyId,
    beforeJson: { labelFa: key.labelFa },
  });
  return { ok: true };
}

/* ------------------------------------------------------------ plan limits */

export async function listAdminAiPlanLimits() {
  const db = getDb();
  const rows = await db.select().from(aiPlanLimits).orderBy(desc(aiPlanLimits.planKey));
  return {
    limits: rows.map((r) => ({
      id: r.id,
      planKey: r.planKey,
      dailyCostCapMicroUsd: r.dailyCostCapMicroUsd,
      monthlyCostCapMicroUsd: r.monthlyCostCapMicroUsd,
      createdAt: new Date(r.createdAt).toISOString(),
      updatedAt: new Date(r.updatedAt).toISOString(),
    })),
  };
}

export async function upsertAdminAiPlanLimit(
  planKey: string,
  input: { dailyCostCapMicroUsd?: number; monthlyCostCapMicroUsd?: number },
  actorUserId: string,
) {
  const db = getDb();
  if (!/^[a-z][a-z0-9_]*$/.test(planKey)) {
    throw new AdminInputError("INVALID_PLAN_KEY", "کلید پلن نامعتبر است.");
  }
  for (const v of [input.dailyCostCapMicroUsd, input.monthlyCostCapMicroUsd]) {
    if (v !== undefined && (!Number.isFinite(v) || v < 0)) {
      throw new AdminInputError("INVALID_CAP", "سقف هزینه باید عدد غیرمنفی باشد.");
    }
  }

  const [existing] = await db
    .select({ id: aiPlanLimits.id, dailyCostCapMicroUsd: aiPlanLimits.dailyCostCapMicroUsd, monthlyCostCapMicroUsd: aiPlanLimits.monthlyCostCapMicroUsd })
    .from(aiPlanLimits)
    .where(eq(aiPlanLimits.planKey, planKey))
    .limit(1);
  const patch: Record<string, number> = {};
  const before: Record<string, number> = {};
  if (input.dailyCostCapMicroUsd !== undefined) {
    before.daily = existing?.dailyCostCapMicroUsd ?? 0;
    patch.dailyCostCapMicroUsd = Math.round(input.dailyCostCapMicroUsd);
  }
  if (input.monthlyCostCapMicroUsd !== undefined) {
    before.monthly = existing?.monthlyCostCapMicroUsd ?? 0;
    patch.monthlyCostCapMicroUsd = Math.round(input.monthlyCostCapMicroUsd);
  }

  if (existing) {
    await db
      .update(aiPlanLimits)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(aiPlanLimits.id, existing.id));
  } else {
    await db.insert(aiPlanLimits).values({
      id: randomUUID(),
      planKey,
      dailyCostCapMicroUsd: patch.dailyCostCapMicroUsd ?? 0,
      monthlyCostCapMicroUsd: patch.monthlyCostCapMicroUsd ?? 0,
    });
  }

  await writeAudit({
    actorUserId,
    action: existing ? "ai.plan_limit_update" : "ai.plan_limit_create",
    entityType: "ai_plan_limit",
    entityId: existing?.id ?? planKey,
    beforeJson: before,
    afterJson: patch,
  });

  const [row] = await db.select().from(aiPlanLimits).where(eq(aiPlanLimits.planKey, planKey)).limit(1);
  return {
    ok: true,
    limit: {
      planKey: row.planKey,
      dailyCostCapMicroUsd: row.dailyCostCapMicroUsd,
      monthlyCostCapMicroUsd: row.monthlyCostCapMicroUsd,
    },
  };
}

/* -------------------------------------------------------- feature switches */

export async function listAdminAiFeatureSwitches() {
  const db = getDb();
  const rows = await db.select().from(aiFeatureSwitches).orderBy(desc(aiFeatureSwitches.feature));
  const gateway = await getGatewaySettings();
  const byFeature = new Map(rows.map((r) => [r.feature, r.enabled]));
  return {
    switches: AI_FEATURES.map((feature) => ({
      feature,
      enabled: byFeature.get(feature) ?? true,
      globalKillSwitchActive: gateway.killSwitchActive,
    })),
  };
}

export async function setAdminAiFeatureSwitch(feature: string, enabled: boolean, actorUserId: string) {
  const db = getDb();
  if (!(AI_FEATURES as readonly string[]).includes(feature)) {
    throw new AdminInputError("INVALID_FEATURE", "ویژگی AI نامعتبر است.");
  }
  const [existing] = await db.select({ id: aiFeatureSwitches.id, enabled: aiFeatureSwitches.enabled }).from(aiFeatureSwitches).where(eq(aiFeatureSwitches.feature, feature)).limit(1);
  if (existing) {
    await db.update(aiFeatureSwitches).set({ enabled, updatedAt: new Date() }).where(eq(aiFeatureSwitches.id, existing.id));
  } else {
    await db.insert(aiFeatureSwitches).values({ id: randomUUID(), feature, enabled });
  }

  await writeAudit({
    actorUserId,
    action: "ai.feature_switch",
    entityType: "ai_feature_switch",
    entityId: feature,
    beforeJson: { enabled: existing ? Boolean(existing.enabled) : true },
    afterJson: { enabled },
  });

  return { ok: true, feature, enabled };
}

/* ------------------------------------------------------- gateway + report */

export async function getAdminAiSettings() {
  const db = getDb();
  const [row] = await db
    .select({
      killSwitchActive: aiGatewaySettings.killSwitchActive,
      textModel: aiGatewaySettings.textModel,
      imageModel: aiGatewaySettings.imageModel,
      provider: aiGatewaySettings.provider,
      baseUrl: aiGatewaySettings.baseUrl,
      updatedAt: aiGatewaySettings.updatedAt,
    })
    .from(aiGatewaySettings)
    .where(eq(aiGatewaySettings.id, "global"))
    .limit(1);
  const settings = await getGatewaySettings();
  return {
    settings: {
      id: "global",
      provider: row?.provider ?? settings.provider,
      textModel: row?.textModel ?? settings.textModel,
      imageModel: row?.imageModel ?? settings.imageModel,
      baseUrl: row?.baseUrl ?? settings.baseUrl,
      killSwitchActive: Boolean(row?.killSwitchActive ?? false),
      updatedAt: new Date(row?.updatedAt ?? Date.now()).toISOString(),
    },
  };
}

export async function updateAdminAiSettings(
  input: { provider?: string; textModel?: string; imageModel?: string; baseUrl?: string },
  actorUserId: string,
) {
  const status = await updateGatewayConfig(input, actorUserId);
  return { ok: true, status };
}

export async function setAdminAiKillSwitch(active: boolean, actorUserId: string) {
  const status = await setKillSwitch(active, actorUserId);
  return { ok: true, killSwitchActive: status.killSwitchActive };
}

export async function adminTestAiConnection(actorUserId: string) {
  const result = await testConnection();
  await writeAudit({
    actorUserId,
    action: "ai.connection_test",
    entityType: "ai_gateway",
    entityId: "global",
    afterJson: { ok: result.ok, mode: result.mode, provider: result.provider, latencyMs: result.latencyMs },
  });
  return result;
}

/** AI usage/cost/error report for the admin (from ai_usage_logs). */
export async function getAdminAiUsageReport(opts: {
  feature?: string | null;
  provider?: string | null;
  status?: string | null;
  from?: string | null;
  to?: string | null;
  limit?: number;
  offset?: number;
}) {
  const db = getDb();
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const offset = Math.max(opts.offset ?? 0, 0);

  const conds = [];
  if (opts.feature) conds.push(eq(aiUsageLogs.feature, opts.feature));
  if (opts.provider) conds.push(eq(aiUsageLogs.provider, opts.provider));
  if (opts.status) conds.push(eq(aiUsageLogs.status, opts.status));
  if (opts.from) {
    const fromMs = new Date(opts.from).getTime();
    if (!Number.isNaN(fromMs)) conds.push(sql`${aiUsageLogs.createdAt} >= ${fromMs}`);
  }
  if (opts.to) {
    const toMs = new Date(opts.to).getTime();
    if (!Number.isNaN(toMs)) conds.push(sql`${aiUsageLogs.createdAt} <= ${toMs}`);
  }
  const where = and(...conds);

  const [summaryRow] = await db
    .select({
      totalCalls: sql<number>`count(*)`,
      successCalls: sql<number>`sum(CASE WHEN ${aiUsageLogs.status} = 'success' THEN 1 ELSE 0 END)`,
      errorCalls: sql<number>`sum(CASE WHEN ${aiUsageLogs.status} = 'error' THEN 1 ELSE 0 END)`,
      blockedCalls: sql<number>`sum(CASE WHEN ${aiUsageLogs.status} LIKE 'blocked_%' THEN 1 ELSE 0 END)`,
      totalCostMicroUsd: sql<number>`sum(${aiUsageLogs.costMicroUsd})`,
      totalTokensIn: sql<number>`sum(${aiUsageLogs.tokensIn})`,
      totalTokensOut: sql<number>`sum(${aiUsageLogs.tokensOut})`,
    })
    .from(aiUsageLogs)
    .where(where);

  const rows = await db
    .select({
      id: aiUsageLogs.id,
      feature: aiUsageLogs.feature,
      provider: aiUsageLogs.provider,
      model: aiUsageLogs.model,
      tokensIn: aiUsageLogs.tokensIn,
      tokensOut: aiUsageLogs.tokensOut,
      costMicroUsd: aiUsageLogs.costMicroUsd,
      latencyMs: aiUsageLogs.latencyMs,
      status: aiUsageLogs.status,
      errorCode: aiUsageLogs.errorCode,
      createdAt: aiUsageLogs.createdAt,
    })
    .from(aiUsageLogs)
    .where(where)
    .orderBy(desc(aiUsageLogs.createdAt))
    .limit(limit)
    .offset(offset);

  return {
    report: {
      totalCalls: summaryRow.totalCalls ?? 0,
      successCalls: summaryRow.successCalls ?? 0,
      errorCalls: summaryRow.errorCalls ?? 0,
      blockedCalls: summaryRow.blockedCalls ?? 0,
      totalCostMicroUsd: summaryRow.totalCostMicroUsd ?? 0,
      totalTokensIn: summaryRow.totalTokensIn ?? 0,
      totalTokensOut: summaryRow.totalTokensOut ?? 0,
    },
    logs: rows.map((r) => ({ ...r, createdAt: new Date(r.createdAt).toISOString() })),
  };
}
