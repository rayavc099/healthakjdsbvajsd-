/**
 * P7-T01 — admin subscription plan management (spec 12).
 *
 * The plan model (Free/Premium/Pro) and every limit are admin-editable:
 * photo analyses per day, AI requests per day, meal/workout plans per
 * month, recipe access, advanced reports, shopping list, data export.
 * Prices stay null until Gate G3 but are editable here so pricing can be
 * set without code changes. Every mutation is audited.
 *
 * The enforcement side (ai-gateway `getUserDailyAiLimit`, photo-analysis
 * `photoAnalysesPerDay`, plan-usage gates) reads the same `limitsJson`, so
 * admin edits apply immediately.
 */

import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/data/db";
import { subscriptionPlans, subscriptions } from "@/data/schema";
import { AdminInputError } from "@/server/admin-users-service";
import { writeAudit } from "@/server/admin-audit";

/** Every limit key the engine understands (spec 12). */
export const PLAN_LIMIT_KEYS = [
  "photoAnalysesPerDay",
  "aiRequestsPerDay",
  "mealPlansPerMonth",
  "workoutPlansPerMonth",
  "recipesAccess",
  "advancedReports",
  "shoppingList",
  "dataExport",
] as const;

const NUMERIC_LIMITS = new Set<string>(["photoAnalysesPerDay", "aiRequestsPerDay", "mealPlansPerMonth", "workoutPlansPerMonth"]);
const BOOLEAN_LIMITS = new Set<string>(["advancedReports", "shoppingList", "dataExport"]);
const RECIPE_ACCESS = new Set(["none", "basic", "all"]);

function normalizeLimits(raw: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (typeof raw !== "object" || raw === null) return out;
  for (const entry of Object.entries(raw as Record<string, unknown>)) {
    const [key, value] = entry;
    if (!(PLAN_LIMIT_KEYS as readonly string[]).includes(key)) continue;
    if (NUMERIC_LIMITS.has(key)) {
      const n = Number(value);
      out[key] = Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
    } else if (BOOLEAN_LIMITS.has(key)) {
      out[key] = Boolean(value);
    } else if (key === "recipesAccess") {
      out[key] = RECIPE_ACCESS.has(String(value)) ? String(value) : "none";
    }
  }
  return out;
}

function parseLimits(raw: string): Record<string, unknown> {
  try {
    return normalizeLimits(JSON.parse(raw));
  } catch {
    return {};
  }
}

export interface AdminPlanView {
  id: string;
  key: string;
  nameFa: string;
  priceMonthlyToman: number | null;
  priceYearlyToman: number | null;
  limitsJson: Record<string, unknown>;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

function toView(row: typeof subscriptionPlans.$inferSelect): AdminPlanView {
  return {
    ...row,
    limitsJson: parseLimits(row.limitsJson),
    isActive: Boolean(row.isActive),
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

export async function listAdminPlans() {
  const db = getDb();
  const rows = await db.select().from(subscriptionPlans).orderBy(desc(subscriptionPlans.sortOrder), desc(subscriptionPlans.key));
  return { plans: rows.map(toView) };
}

export async function getAdminPlan(planId: string) {
  const db = getDb();
  const [row] = await db.select().from(subscriptionPlans).where(eq(subscriptionPlans.id, planId)).limit(1);
  if (!row) return null;
  return toView(row);
}

function validatePrice(value: unknown, label: string): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) {
    throw new AdminInputError("INVALID_PRICE", `قیمت ${label} باید عدد غیرمنفی باشد.`);
  }
  return Math.round(n);
}

export async function createAdminPlan(
  input: {
    key: string;
    nameFa: string;
    priceMonthlyToman?: number | null;
    priceYearlyToman?: number | null;
    limitsJson?: Record<string, unknown> | string | null;
    sortOrder?: number;
    isActive?: boolean;
  },
  actorUserId: string,
) {
  const db = getDb();
  const key = input.key?.trim().toLowerCase();
  const nameFa = input.nameFa?.trim();
  if (!key || !nameFa) throw new AdminInputError("VALIDATION_ERROR", "کلید و نام فارسی پلن الزامی هستند.");
  if (!/^[a-z][a-z0-9_]*$/.test(key)) {
    throw new AdminInputError("INVALID_PLAN_KEY", "کلید پلن فقط حرف کوچک انگلیسی، عدد و زیرخط مجاز است.");
  }
  const [existing] = await db.select({ id: subscriptionPlans.id }).from(subscriptionPlans).where(eq(subscriptionPlans.key, key)).limit(1);
  if (existing) throw new AdminInputError("PLAN_EXISTS", "پلن با این کلید قبلاً وجود دارد.");

  const rawLimits = typeof input.limitsJson === "string" ? input.limitsJson : JSON.stringify(input.limitsJson ?? {});
  const [plan] = await db
    .insert(subscriptionPlans)
    .values({
      id: randomUUID(),
      key,
      nameFa,
      priceMonthlyToman: validatePrice(input.priceMonthlyToman, "ماهانه"),
      priceYearlyToman: validatePrice(input.priceYearlyToman, "سالانه"),
      limitsJson: rawLimits,
      sortOrder: input.sortOrder ?? 0,
      isActive: input.isActive ?? true,
    })
    .returning();

  await writeAudit({
    actorUserId,
    action: "plan.create",
    entityType: "subscription_plan",
    entityId: plan.id,
    afterJson: { key, nameFa, limits: parseLimits(rawLimits) },
  });
  return { ok: true, plan: toView(plan) };
}

export async function updateAdminPlan(
  planId: string,
  input: {
    key?: string;
    nameFa?: string;
    priceMonthlyToman?: number | null;
    priceYearlyToman?: number | null;
    limitsJson?: Record<string, unknown> | string | null;
    sortOrder?: number;
    isActive?: boolean;
  },
  actorUserId: string,
) {
  const db = getDb();
  const [existing] = await db.select().from(subscriptionPlans).where(eq(subscriptionPlans.id, planId)).limit(1);
  if (!existing) return null;

  const patch: Record<string, unknown> = { updatedAt: new Date() };
  const before: Record<string, unknown> = {};

  if (input.key !== undefined) {
    const key = input.key.trim().toLowerCase();
    if (!/^[a-z][a-z0-9_]*$/.test(key)) {
      throw new AdminInputError("INVALID_PLAN_KEY", "کلید پلن فقط حرف کوچک انگلیسی، عدد و زیرخط مجاز است.");
    }
    const [dup] = await db.select({ id: subscriptionPlans.id }).from(subscriptionPlans).where(eq(subscriptionPlans.key, key)).limit(1);
    if (dup && dup.id !== planId) throw new AdminInputError("PLAN_EXISTS", "پلن با این کلید قبلاً وجود دارد.");
    before.key = existing.key;
    patch.key = key;
  }
  if (input.nameFa !== undefined) {
    const nameFa = input.nameFa.trim();
    if (!nameFa) throw new AdminInputError("VALIDATION_ERROR", "نام فارسی پلن الزامی است.");
    before.nameFa = existing.nameFa;
    patch.nameFa = nameFa;
  }
  if (input.priceMonthlyToman !== undefined) {
    before.priceMonthlyToman = existing.priceMonthlyToman;
    patch.priceMonthlyToman = validatePrice(input.priceMonthlyToman, "ماهانه");
  }
  if (input.priceYearlyToman !== undefined) {
    before.priceYearlyToman = existing.priceYearlyToman;
    patch.priceYearlyToman = validatePrice(input.priceYearlyToman, "سالانه");
  }
  if (input.limitsJson !== undefined) {
    const raw = typeof input.limitsJson === "string" ? input.limitsJson : JSON.stringify(input.limitsJson);
    const parsed = parseLimits(raw);
    // reject unknown keys before writing
    for (const k of Object.keys(typeof input.limitsJson === "string" ? (JSON.parse(raw) ?? {}) : input.limitsJson ?? {})) {
      if (!(PLAN_LIMIT_KEYS as readonly string[]).includes(k)) {
        throw new AdminInputError("UNKNOWN_LIMIT_KEY", `کلید محدودیت نامعتبر است: ${k}`);
      }
    }
    before.limitsJson = parseLimits(existing.limitsJson);
    patch.limitsJson = JSON.stringify(parsed);
  }
  if (input.sortOrder !== undefined) {
    if (!Number.isFinite(input.sortOrder) || input.sortOrder < 0) {
      throw new AdminInputError("VALIDATION_ERROR", "ترتیب باید عدد غیرمنفی باشد.");
    }
    before.sortOrder = existing.sortOrder;
    patch.sortOrder = input.sortOrder;
  }
  if (input.isActive !== undefined) {
    before.isActive = existing.isActive;
    patch.isActive = input.isActive;
  }

  await db.update(subscriptionPlans).set(patch).where(eq(subscriptionPlans.id, planId));
  await writeAudit({
    actorUserId,
    action: "plan.update",
    entityType: "subscription_plan",
    entityId: planId,
    beforeJson: before,
    afterJson: patch,
  });
  return { ok: true, plan: await getAdminPlan(planId) };
}

export async function deleteAdminPlan(planId: string, actorUserId: string) {
  const db = getDb();
  const [existing] = await db.select().from(subscriptionPlans).where(eq(subscriptionPlans.id, planId)).limit(1);
  if (!existing) return null;
  // Guard: never delete a plan that active subscriptions still reference.
  const [activeSub] = await db
    .select({ id: subscriptions.id })
    .from(subscriptions)
    .where(eq(subscriptions.planId, planId))
    .limit(1);
  if (activeSub) throw new AdminInputError("PLAN_IN_USE", "این پلن هنوز در اشتراک فعال است؛ ابتدا اشتراک‌ها را تغییر دهید.");
  await db.delete(subscriptionPlans).where(eq(subscriptionPlans.id, planId));
  await writeAudit({
    actorUserId,
    action: "plan.delete",
    entityType: "subscription_plan",
    entityId: planId,
    beforeJson: { key: existing.key, nameFa: existing.nameFa },
  });
  return { ok: true };
}

/** Summary of which limits the engine enforces (for the UI help text). */
export function getPlanLimitSchema() {
  return {
    numericLimits: NUMERIC_LIMITS,
    booleanLimits: BOOLEAN_LIMITS,
    recipesAccessValues: Array.from(RECIPE_ACCESS),
  };
}
