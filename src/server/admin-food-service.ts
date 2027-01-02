/**
 * Admin food management service (P6-T03, spec 13 — Nutrition Editor).
 *
 * Full CRUD for reference foods, source + verification level, image,
 * duplicate merging, deactivation, change history (via the audit log), and
 * suspicious-data flagging. Foods are shared reference data: admins edit
 * them for every user, and every write is audited.
 */

import { randomUUID } from "node:crypto";
import { and, desc, eq, like, or, sql } from "drizzle-orm";
import { getDb } from "@/data/db";
import {
  foodAliases,
  foodItems,
  foodNutrients,
  foodPortions,
  foodSources,
  mealLogItems,
  mealPlanEntries,
  packagedProducts,
  recipeIngredients,
  recipeSubstitutes,
  userFoodPreferences,
  userPantryItems,
  shoppingListChecks,
} from "@/data/schema";
import { writeAudit } from "@/server/admin-audit";
import { AdminInputError } from "@/server/admin-users-service";
import { faSearchKey, normalizeFaText } from "@/lib/fa";

/** Allowed food categories (same vocabulary as the seed data). */
export const FOOD_CATEGORIES = [
  "grain", "meat", "dairy", "legume", "vegetable", "fruit", "nut", "oil",
  "drink", "prepared", "restaurant", "iranian", "packaged", "supplement",
] as const;

/** Allowed preparation methods. */
export const PREPARATION_METHODS = ["raw", "cooked", "fried", "grilled", "baked", "boiled"] as const;

/** Verification levels (spec: who may trust a food's numbers). */
export const VERIFICATION_STATUSES = ["verified", "estimated", "user_created"] as const;

export interface AdminFoodInput {
  nameFa?: string;
  nameEn?: string | null;
  imageUrl?: string | null;
  category?: string;
  preparationMethod?: string;
  sourceId?: string | null;
  sourceRef?: string | null;
  sourceVersion?: string | null;
  verificationStatus?: string;
  aliases?: string[];
  nutrients?: Record<string, number>;
  portions?: Array<{
    unit: string;
    labelFa: string;
    gramsPerUnit?: number | null;
    mlPerUnit?: number | null;
    isDefault?: boolean;
  }>;
}

export interface AdminFoodNutrient {
  nutrientKey: string;
  amountPer100g: number;
}

export interface AdminFoodSummary {
  id: string;
  nameFa: string;
  nameEn: string | null;
  category: string;
  preparationMethod: string;
  imageUrl: string | null;
  verificationStatus: string;
  verifiedBy: string | null;
  sourceId: string | null;
  sourceRef: string | null;
  isActive: boolean;
  aliasCount: number;
  nutrientCount: number;
  createdAt: string;
  updatedAt: string;
}

function validateCategory(category: string) {
  if (!(FOOD_CATEGORIES as readonly string[]).includes(category)) {
    throw new AdminInputError("INVALID_CATEGORY", "کتگوری غذا نامعتبر است.");
  }
}

function validateNutrients(nutrients: Record<string, number> | undefined) {
  if (!nutrients) return;
  for (const [key, amount] of Object.entries(nutrients)) {
    if (!/^[a-z][a-z0-9_]*$/.test(key)) {
      throw new AdminInputError("INVALID_NUTRIENT_KEY", `کلید ماده مغذی نامعتبر است: ${key}`);
    }
    if (!Number.isFinite(amount) || amount < 0) {
      throw new AdminInputError("INVALID_NUTRIENT_AMOUNT", `مقدار ماده مغذی ${key} باید عدد غیرمنفی باشد.`);
    }
  }
}

/** List reference foods for the admin panel, newest first. */
export async function listAdminFoods(opts: {
  search?: string | null;
  category?: string | null;
  verificationStatus?: string | null;
  includeInactive?: boolean;
  limit?: number;
  offset?: number;
}) {
  const db = getDb();
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const offset = Math.max(opts.offset ?? 0, 0);

  const conds: Array<ReturnType<typeof sql>> = [];
  conds.push(sql`${foodItems.ownerUserId} IS NULL`); // reference foods only
  if (opts.search) {
    const pattern = `%${opts.search.trim()}%`;
    conds.push(or(like(foodItems.nameFa, pattern), like(foodItems.nameEn, pattern), like(foodItems.searchKey, pattern))!);
  }
  if (opts.category && (FOOD_CATEGORIES as readonly string[]).includes(opts.category)) {
    conds.push(eq(foodItems.category, opts.category));
  }
  if (opts.verificationStatus && (VERIFICATION_STATUSES as readonly string[]).includes(opts.verificationStatus)) {
    conds.push(eq(foodItems.verificationStatus, opts.verificationStatus));
  }
  if (!opts.includeInactive) {
    conds.push(eq(foodItems.isActive, true));
  }
  const where = and(...conds);

  const rows = await db
    .select({
      id: foodItems.id,
      nameFa: foodItems.nameFa,
      nameEn: foodItems.nameEn,
      category: foodItems.category,
      preparationMethod: foodItems.preparationMethod,
      imageUrl: foodItems.imageUrl,
      verificationStatus: foodItems.verificationStatus,
      verifiedBy: foodItems.verifiedBy,
      sourceId: foodItems.sourceId,
      sourceRef: foodItems.sourceRef,
      isActive: foodItems.isActive,
      aliasCount: sql<number>`(SELECT count(*) FROM ${foodAliases} WHERE ${foodAliases.foodItemId} = ${foodItems.id})`,
      nutrientCount: sql<number>`(SELECT count(*) FROM ${foodNutrients} WHERE ${foodNutrients.foodItemId} = ${foodItems.id})`,
      createdAt: foodItems.createdAt,
      updatedAt: foodItems.updatedAt,
    })
    .from(foodItems)
    .where(where)
    .orderBy(desc(foodItems.nameFa))
    .limit(limit)
    .offset(offset);

  const [countRow] = await db
    .select({ count: sql<number>`count(*)` })
    .from(foodItems)
    .where(where);

  return {
    foods: rows.map((r) => ({
      ...r,
      isActive: Boolean(r.isActive),
      createdAt: new Date(r.createdAt).toISOString(),
      updatedAt: new Date(r.updatedAt).toISOString(),
    })),
    total: countRow.count,
  };
}

/** Full admin detail: nutrients, portions and aliases included. */
export async function getAdminFood(foodId: string) {
  const db = getDb();
  const [food] = await db
    .select()
    .from(foodItems)
    .where(and(eq(foodItems.id, foodId), sql`${foodItems.ownerUserId} IS NULL`))
    .limit(1);
  if (!food) return null;

  const [source] = await db
    .select({ key: foodSources.key, nameFa: foodSources.nameFa })
    .from(foodSources)
    .where(eq(foodSources.id, food.sourceId ?? "__none__"))
    .limit(1);

  const nutrients = await db
    .select({ nutrientKey: foodNutrients.nutrientKey, amountPer100g: foodNutrients.amountPer100g })
    .from(foodNutrients)
    .where(eq(foodNutrients.foodItemId, foodId));
  const portions = await db
    .select({
      unit: foodPortions.unit,
      labelFa: foodPortions.labelFa,
      gramsPerUnit: foodPortions.gramsPerUnit,
      mlPerUnit: foodPortions.mlPerUnit,
      isDefault: foodPortions.isDefault,
    })
    .from(foodPortions)
    .where(eq(foodPortions.foodItemId, foodId));
  const aliases = await db
    .select({ alias: foodAliases.alias })
    .from(foodAliases)
    .where(eq(foodAliases.foodItemId, foodId));

  return {
    ...food,
    isActive: Boolean(food.isActive),
    source: source ?? null,
    nutrients: nutrients.map((n) => ({ key: n.nutrientKey, amountPer100g: n.amountPer100g })),
    portions: portions.map((p) => ({
      unit: p.unit,
      labelFa: p.labelFa,
      gramsPerUnit: p.gramsPerUnit,
      mlPerUnit: p.mlPerUnit,
      isDefault: Boolean(p.isDefault),
    })),
    aliases: aliases.map((a) => a.alias),
    createdAt: new Date(food.createdAt).toISOString(),
    updatedAt: new Date(food.updatedAt).toISOString(),
  };
}

/** Create a reference food. Audited. */
export async function createAdminFood(input: AdminFoodInput, actorUserId: string) {
  const db = getDb();
  const nameFa = input.nameFa?.trim();
  if (!nameFa) throw new AdminInputError("VALIDATION_ERROR", "نام فارسی غذا الزامی است.");
  if (nameFa.length > 120) throw new AdminInputError("VALIDATION_ERROR", "نام غذا حداکثر ۱۲۰ نویسه است.");
  const category = input.category?.trim() ?? "prepared";
  validateCategory(category);
  if (input.sourceId) {
    const [source] = await db.select({ id: foodSources.id }).from(foodSources).where(eq(foodSources.id, input.sourceId)).limit(1);
    if (!source) throw new AdminInputError("SOURCE_NOT_FOUND", "منبع غذا یافت نشد.");
  }
  validateNutrients(input.nutrients);

  const status = input.verificationStatus ?? "estimated";
  if (!(VERIFICATION_STATUSES as readonly string[]).includes(status)) {
    throw new AdminInputError("INVALID_VERIFICATION", "سطح اعتبار نامعتبر است.");
  }
  const verificationStatus = status === "verified" ? "estimated" : status; // creation is never auto-verified
  const preparationMethod = input.preparationMethod?.trim() ?? "raw";
  if (!(PREPARATION_METHODS as readonly string[]).includes(preparationMethod)) {
    throw new AdminInputError("INVALID_PREPARATION", "روش پخت نامعتبر است.");
  }

  const [food] = await db
    .insert(foodItems)
    .values({
      id: randomUUID(),
      nameFa,
      nameEn: input.nameEn?.trim() || null,
      searchKey: faSearchKey(nameFa),
      imageUrl: input.imageUrl?.trim() || null,
      category,
      preparationMethod,
      visibility: "reference",
      verificationStatus,
      sourceId: input.sourceId ?? null,
      sourceRef: input.sourceRef?.trim() || null,
      sourceVersion: input.sourceVersion?.trim() || null,
    })
    .returning();

  if (input.aliases) await addAliases(db, food.id, input.aliases);
  if (input.nutrients) await setNutrients(db, food.id, input.nutrients);
  if (input.portions) await addPortions(db, food.id, input.portions);

  await writeAudit({
    actorUserId,
    action: "food.create",
    entityType: "food",
    entityId: food.id,
    afterJson: { nameFa, category, verificationStatus },
  });

  return { ok: true, food: await getAdminFood(food.id) };
}

/** Update a reference food's fields. Audited with before/after. */
export async function updateAdminFood(foodId: string, input: AdminFoodInput, actorUserId: string) {
  const db = getDb();
  const [food] = await db
    .select()
    .from(foodItems)
    .where(and(eq(foodItems.id, foodId), sql`${foodItems.ownerUserId} IS NULL`))
    .limit(1);
  if (!food) return null;

  const patch: Record<string, unknown> = { updatedAt: new Date() };
  const before: Record<string, unknown> = {};

  if (input.nameFa !== undefined) {
    const nameFa = input.nameFa.trim();
    if (!nameFa) throw new AdminInputError("VALIDATION_ERROR", "نام فارسی غذا الزامی است.");
    if (nameFa.length > 120) throw new AdminInputError("VALIDATION_ERROR", "نام غذا حداکثر ۱۲۰ نویسه است.");
    before.nameFa = food.nameFa;
    patch.nameFa = nameFa;
    patch.searchKey = faSearchKey(nameFa);
  }
  if (input.nameEn !== undefined) {
    before.nameEn = food.nameEn;
    patch.nameEn = input.nameEn?.trim() || null;
  }
  if (input.imageUrl !== undefined) {
    before.imageUrl = food.imageUrl;
    patch.imageUrl = input.imageUrl?.trim() || null;
  }
  if (input.category !== undefined) {
    validateCategory(input.category.trim());
    before.category = food.category;
    patch.category = input.category.trim();
  }
  if (input.preparationMethod !== undefined) {
    if (!(PREPARATION_METHODS as readonly string[]).includes(input.preparationMethod)) {
      throw new AdminInputError("INVALID_PREPARATION", "روش پخت نامعتبر است.");
    }
    before.preparationMethod = food.preparationMethod;
    patch.preparationMethod = input.preparationMethod;
  }
  if (input.sourceId !== undefined) {
    if (input.sourceId) {
      const [source] = await db.select({ id: foodSources.id }).from(foodSources).where(eq(foodSources.id, input.sourceId)).limit(1);
      if (!source) throw new AdminInputError("SOURCE_NOT_FOUND", "منبع غذا یافت نشد.");
    }
    before.sourceId = food.sourceId;
    patch.sourceId = input.sourceId?.trim() || null;
  }
  if (input.sourceRef !== undefined) {
    before.sourceRef = food.sourceRef;
    patch.sourceRef = input.sourceRef?.trim() || null;
  }
  if (input.sourceVersion !== undefined) {
    before.sourceVersion = food.sourceVersion;
    patch.sourceVersion = input.sourceVersion?.trim() || null;
  }
  validateNutrients(input.nutrients);

  await db.update(foodItems).set(patch).where(eq(foodItems.id, foodId));

  if (input.aliases) await addAliases(db, foodId, input.aliases);
  if (input.nutrients) await setNutrients(db, foodId, input.nutrients);
  if (input.portions) await addPortions(db, foodId, input.portions);

  await writeAudit({
    actorUserId,
    action: "food.update",
    entityType: "food",
    entityId: foodId,
    beforeJson: before,
    afterJson: patch,
  });

  return { ok: true, food: await getAdminFood(foodId) };
}

/** Mark a food as verified (Nutrition Editor). Audited. */
export async function verifyAdminFood(foodId: string, actorUserId: string) {
  const db = getDb();
  const [food] = await db
    .select({ id: foodItems.id, verificationStatus: foodItems.verificationStatus, verifiedBy: foodItems.verifiedBy })
    .from(foodItems)
    .where(and(eq(foodItems.id, foodId), sql`${foodItems.ownerUserId} IS NULL`))
    .limit(1);
  if (!food) return null;

  await db
    .update(foodItems)
    .set({ verificationStatus: "verified", verifiedBy: actorUserId, updatedAt: new Date() })
    .where(eq(foodItems.id, foodId));

  await writeAudit({
    actorUserId,
    action: "food.verify",
    entityType: "food",
    entityId: foodId,
    beforeJson: { verificationStatus: food.verificationStatus, verifiedBy: food.verifiedBy },
    afterJson: { verificationStatus: "verified", verifiedBy: actorUserId },
  });

  return { ok: true, verificationStatus: "verified", verifiedBy: actorUserId };
}

/** Flag a food as suspicious data (with a reason). Audited. */
export async function flagAdminFood(foodId: string, reason: string, actorUserId: string) {
  const db = getDb();
  const reasonTrim = reason.trim();
  if (!reasonTrim) throw new AdminInputError("REASON_REQUIRED", "برای علامت‌گذاری داده مشکوک، دلیل الزامی است.");
  if (reasonTrim.length > 300) throw new AdminInputError("VALIDATION_ERROR", "دلیل حداکثر ۳۰۰ نویسه است.");

  const [food] = await db
    .select({ id: foodItems.id })
    .from(foodItems)
    .where(and(eq(foodItems.id, foodId), sql`${foodItems.ownerUserId} IS NULL`))
    .limit(1);
  if (!food) return null;

  await writeAudit({
    actorUserId,
    action: "food.flag",
    entityType: "food",
    entityId: foodId,
    afterJson: { reason: reasonTrim },
  });

  return { ok: true, flagged: true, reason: reasonTrim };
}

/** Deactivate a reference food (soft removal). Audited with before/after. */
export async function deactivateAdminFood(foodId: string, actorUserId: string) {
  const db = getDb();
  const [food] = await db
    .select({ id: foodItems.id, isActive: foodItems.isActive })
    .from(foodItems)
    .where(and(eq(foodItems.id, foodId), sql`${foodItems.ownerUserId} IS NULL`))
    .limit(1);
  if (!food) return null;

  await db.update(foodItems).set({ isActive: false, updatedAt: new Date() }).where(eq(foodItems.id, foodId));

  await writeAudit({
    actorUserId,
    action: "food.deactivate",
    entityType: "food",
    entityId: foodId,
    beforeJson: { isActive: Boolean(food.isActive) },
    afterJson: { isActive: false },
  });

  return { ok: true, isActive: false };
}

/**
 * Merge a duplicate food into the target food: all child rows (aliases,
 * nutrients, portions, user preferences, packaged products, meal/recipe
 * references) are moved to the target, the source is deactivated (not
 * deleted — history survives). Audited.
 */
export async function mergeAdminFoods(sourceId: string, targetId: string, actorUserId: string) {
  const db = getDb();
  if (sourceId === targetId) {
    throw new AdminInputError("SAME_FOOD", "غذایی با غذای هدف یکسان است.");
  }
  const [source] = await db
    .select({ id: foodItems.id, nameFa: foodItems.nameFa })
    .from(foodItems)
    .where(and(eq(foodItems.id, sourceId), sql`${foodItems.ownerUserId} IS NULL`))
    .limit(1);
  if (!source) return null;
  const [target] = await db
    .select({ id: foodItems.id, nameFa: foodItems.nameFa, isActive: foodItems.isActive })
    .from(foodItems)
    .where(and(eq(foodItems.id, targetId), sql`${foodItems.ownerUserId} IS NULL`))
    .limit(1);
  if (!target) return null;

  await writeAudit({
    actorUserId,
    action: "food.merge",
    entityType: "food",
    entityId: targetId,
    afterJson: { sourceId, sourceNameFa: source.nameFa, targetNameFa: target.nameFa },
  });

  db.transaction((tx) => {
    // aliases: move missing ones, then delete
    const sourceAliases = tx.all(sql`SELECT alias, normalized_alias FROM food_aliases WHERE food_item_id = ${sourceId}`) as Array<{ alias: string; normalized_alias: string }>;
    for (const a of sourceAliases) {
      const existing = tx.get(sql`SELECT id FROM food_aliases WHERE food_item_id = ${targetId} AND normalized_alias = ${a.normalized_alias}`) as { id: string } | undefined;
      if (!existing) {
        tx.run(sql`INSERT INTO food_aliases (id, food_item_id, alias, normalized_alias, search_key, created_at) VALUES (${randomUUID()}, ${targetId}, ${a.alias}, ${a.normalized_alias}, ${faSearchKey(a.alias)}, ${new Date().getTime()})`);
      }
    }
    tx.run(sql`DELETE FROM food_aliases WHERE food_item_id = ${sourceId}`);

    // nutrients: target wins; missing keys are filled from source
    const sourceNutrients = tx.all(sql`SELECT nutrient_key, amount_per_100g FROM food_nutrients WHERE food_item_id = ${sourceId}`) as Array<{ nutrient_key: string; amount_per_100g: number }>;
    for (const n of sourceNutrients) {
      const existing = tx.get(sql`SELECT id FROM food_nutrients WHERE food_item_id = ${targetId} AND nutrient_key = ${n.nutrient_key}`) as { id: string } | undefined;
      if (!existing) {
        tx.run(sql`INSERT INTO food_nutrients (id, food_item_id, nutrient_key, amount_per_100g, unit, created_at) VALUES (${randomUUID()}, ${targetId}, ${n.nutrient_key}, ${n.amount_per_100g}, ${nutrientUnit(n.nutrient_key)}, ${new Date().getTime()})`);
      }
    }
    tx.run(sql`DELETE FROM food_nutrients WHERE food_item_id = ${sourceId}`);

    // portions: target wins; missing units are filled from source
    const sourcePortions = tx.all(sql`SELECT unit, label_fa, grams_per_unit, ml_per_unit, is_default FROM food_portions WHERE food_item_id = ${sourceId}`) as Array<{
      unit: string; label_fa: string; grams_per_unit: number | null; ml_per_unit: number | null; is_default: number;
    }>;
    for (const p of sourcePortions) {
      const existing = tx.get(sql`SELECT id FROM food_portions WHERE food_item_id = ${targetId} AND unit = ${p.unit}`) as { id: string } | undefined;
      if (!existing) {
        tx.run(sql`INSERT INTO food_portions (id, food_item_id, unit, label_fa, grams_per_unit, ml_per_unit, is_default, created_at) VALUES (${randomUUID()}, ${targetId}, ${p.unit}, ${p.label_fa}, ${p.grams_per_unit}, ${p.ml_per_unit}, ${p.is_default}, ${new Date().getTime()})`);
      }
    }
    tx.run(sql`DELETE FROM food_portions WHERE food_item_id = ${sourceId}`);

    // everything that references the source food moves to the target
    for (const { table, column } of [
      { table: "user_food_preferences", column: "food_item_id" },
      { table: "packaged_products", column: "food_item_id" },
      { table: "meal_log_items", column: "food_item_id" },
      { table: "recipe_ingredients", column: "food_item_id" },
      { table: "recipe_substitutes", column: "food_item_id" },
      { table: "meal_plan_entries", column: "food_item_id" },
      { table: "user_pantry_items", column: "food_item_id" },
      { table: "shopping_list_checks", column: "food_item_id" },
    ]) {
      tx.run(sql`UPDATE ${sql.raw(table)} SET ${sql.raw(column)} = ${targetId} WHERE ${sql.raw(column)} = ${sourceId}`);
    }

    // deactivate the source (kept for history), target becomes active
    tx.run(sql`UPDATE food_items SET is_active = 0, updated_at = ${new Date().getTime()} WHERE id = ${sourceId}`);
    tx.run(sql`UPDATE food_items SET is_active = 1, updated_at = ${new Date().getTime()} WHERE id = ${targetId}`);
  });

  return { ok: true, sourceId, targetId, sourceDeactivated: true };
}

/** Replace all nutrients of a food (bulk edit). Audited. */
export async function replaceAdminFoodNutrients(foodId: string, nutrients: Record<string, number>, actorUserId: string) {
  const db = getDb();
  validateNutrients(nutrients);
  const [food] = await db
    .select({ id: foodItems.id, nameFa: foodItems.nameFa })
    .from(foodItems)
    .where(and(eq(foodItems.id, foodId), sql`${foodItems.ownerUserId} IS NULL`))
    .limit(1);
  if (!food) return null;

  const before = await db
    .select({ nutrientKey: foodNutrients.nutrientKey, amountPer100g: foodNutrients.amountPer100g })
    .from(foodNutrients)
    .where(eq(foodNutrients.foodItemId, foodId));

  await setNutrients(db, foodId, nutrients);

  await writeAudit({
    actorUserId,
    action: "food.nutrients_update",
    entityType: "food",
    entityId: foodId,
    beforeJson: { nutrients: before.map((n) => ({ key: n.nutrientKey, amountPer100g: n.amountPer100g })) },
    afterJson: { nutrients },
  });

  return { ok: true, nutrients };
}

async function addAliases(db: ReturnType<typeof getDb>, foodId: string, aliases: string[]) {
  const seen = new Set<string>();
  for (const raw of aliases) {
    const alias = raw.trim();
    if (!alias || seen.has(alias)) continue;
    seen.add(alias);
    const normalized = normalizeFaText(alias);
    const [existing] = await db
      .select({ id: foodAliases.id })
      .from(foodAliases)
      .where(and(eq(foodAliases.foodItemId, foodId), eq(foodAliases.normalizedAlias, normalized)))
      .limit(1);
    if (existing) continue;
    await db
      .insert(foodAliases)
      .values({ id: randomUUID(), foodItemId: foodId, alias, normalizedAlias: normalized, searchKey: faSearchKey(alias) });
  }
}

/** Unit of a nutrient amount, derived from its key (spec 5.3, per 100 g). */
function nutrientUnit(key: string): string {
  if (key.endsWith("_kcal")) return "kcal";
  if (key.endsWith("_mg")) return "mg";
  return "g";
}

async function setNutrients(db: ReturnType<typeof getDb>, foodId: string, nutrients: Record<string, number>) {
  await db.delete(foodNutrients).where(eq(foodNutrients.foodItemId, foodId));
  await db
    .insert(foodNutrients)
    .values(
      Object.entries(nutrients).map(([nutrientKey, amountPer100g]) => ({
        id: randomUUID(),
        foodItemId: foodId,
        nutrientKey,
        amountPer100g,
        unit: nutrientUnit(nutrientKey),
      })),
    );
}

async function addPortions(
  db: ReturnType<typeof getDb>,
  foodId: string,
  portions: Array<{ unit: string; labelFa: string; gramsPerUnit?: number | null; mlPerUnit?: number | null; isDefault?: boolean }>,
) {
  for (const p of portions) {
    const unit = p.unit.trim();
    if (!unit) throw new AdminInputError("VALIDATION_ERROR", "واحد پیمانه الزامی است.");
    if (p.gramsPerUnit != null && (!Number.isFinite(p.gramsPerUnit) || p.gramsPerUnit < 0)) {
      throw new AdminInputError("VALIDATION_ERROR", "گرم بر واحد باید عدد غیرمنفی باشد.");
    }
    const normalized = normalizeFaText(p.labelFa ?? "");
    const [existing] = await db
      .select({ id: foodPortions.id })
      .from(foodPortions)
      .where(and(eq(foodPortions.foodItemId, foodId), eq(foodPortions.unit, unit)))
      .limit(1);
    if (existing) continue;
    await db
      .insert(foodPortions)
      .values({
        id: randomUUID(),
        foodItemId: foodId,
        unit,
        labelFa: p.labelFa ?? "",
        gramsPerUnit: p.gramsPerUnit ?? null,
        mlPerUnit: p.mlPerUnit ?? null,
        isDefault: p.isDefault ?? false,
      });
  }
}
