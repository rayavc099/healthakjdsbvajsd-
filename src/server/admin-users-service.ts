/**
 * Admin user management service (P6-T02, spec 13).
 *
 * Listing/filtering, plan and status changes, account deletion, health-data
 * access (only for authorized roles and always audited), and manual
 * notifications. Admin-facing rows NEVER include health data — health data
 * lives behind its own explicit, audited access point.
 */

import { randomUUID } from "node:crypto";
import { and, desc, eq, like, or, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/data/db";
import {
  notifications,
  subscriptionPlans,
  subscriptions,
  userConsents,
  userGoals,
  userProfiles,
  users,
} from "@/data/schema";
import { writeAudit } from "@/server/admin-audit";

export interface AdminUserListFilters {
  search?: string | null;
  plan?: string | null;
  status?: string | null;
  limit?: number;
  offset?: number;
}

export interface AdminUserRow {
  id: string;
  phone: string | null;
  email: string | null;
  displayName: string | null;
  status: string;
  suspendedReason: string | null;
  lastActiveAt: string | null;
  createdAt: string;
  deletionRequestedAt: string | null;
  planKey: string | null;
  subscriptionStatus: string | null;
}

/** Validation error the routes translate into 422. */
export class AdminInputError extends Error {
  constructor(
    public code: string,
    messageFa: string,
  ) {
    super(messageFa);
  }
}

function toAdminUser(row: {
  id: string;
  phone: string | null;
  email: string | null;
  displayName: string | null;
  status: string;
  suspendedReason: string | null;
  lastActiveAt: Date | number | null;
  createdAt: Date | number;
  deletionRequestedAt: Date | number | null;
  planKey?: string | null;
  subscriptionStatus?: string | null;
}): AdminUserRow {
  return {
    id: row.id,
    phone: row.phone,
    email: row.email,
    displayName: row.displayName,
    status: row.status,
    suspendedReason: row.suspendedReason,
    lastActiveAt: row.lastActiveAt ? new Date(row.lastActiveAt as number).toISOString() : null,
    createdAt: new Date(row.createdAt as number).toISOString(),
    deletionRequestedAt: row.deletionRequestedAt ? new Date(row.deletionRequestedAt as number).toISOString() : null,
    planKey: row.planKey ?? null,
    subscriptionStatus: row.subscriptionStatus ?? null,
  };
}

/**
 * Tables referencing users.id, in safe deletion order (children that
 * reference intermediate rows are removed through their parents first).
 * `audit_logs` is handled separately: the actor is nulled, never deleted.
 */
const USER_DEPENDENT_TABLES: Array<{ table: string; column: string }> = [
  { table: "ai_messages", column: "conversation_id" }, // via user's conversations — resolved in transaction
  { table: "workout_sets", column: "workout_session_id" }, // via user's sessions
  { table: "workout_plan_exercises", column: "workout_plan_id" }, // via user's plans
  { table: "habit_completions", column: "habit_id" }, // via user's habits
  { table: "ai_pending_actions", column: "user_id" },
  { table: "ai_memory_entries", column: "user_id" },
  { table: "ai_usage_logs", column: "user_id" },
  { table: "ai_conversations", column: "user_id" },
  { table: "user_settings", column: "user_id" },
  { table: "user_consents", column: "user_id" },
  { table: "user_water_preferences", column: "user_id" },
  { table: "user_food_preferences", column: "user_id" },
  { table: "user_habits", column: "user_id" },
  { table: "habits", column: "user_id" },
  { table: "user_goals", column: "user_id" },
  { table: "user_profiles", column: "user_id" },
  { table: "body_measurements", column: "user_id" },
  { table: "weight_logs", column: "user_id" },
  { table: "water_logs", column: "user_id" },
  { table: "meal_photos", column: "user_id" },
  { table: "voice_recordings", column: "user_id" },
  { table: "meal_logs", column: "user_id" },
  { table: "meal_plan_entries", column: "user_id" },
  { table: "workout_sessions", column: "user_id" },
  { table: "workout_plans", column: "user_id" },
  { table: "food_items", column: "owner_user_id" },
  { table: "recipes", column: "created_by_user_id" },
  { table: "photo_journal_entries", column: "user_id" },
  { table: "user_pantry_items", column: "user_id" },
  { table: "shopping_list_checks", column: "user_id" },
  { table: "notifications", column: "user_id" },
  { table: "payments", column: "user_id" },
  { table: "subscriptions", column: "user_id" },
  { table: "user_admin_roles", column: "user_id" },
];

/**
 * List users for the admin panel. Search covers id/phone/email/displayName;
 * filters cover plan key and status. Deleted users are always excluded.
 */
export async function listAdminUsers(filters: AdminUserListFilters = {}) {
  const db = getDb();
  const limit = Math.min(Math.max(filters.limit ?? 50, 1), 200);
  const offset = Math.max(filters.offset ?? 0, 0);

  const conds: SQL[] = [sql`${users.deletedAt} IS NULL`];
  if (filters.search) {
    const pattern = `%${filters.search.trim()}%`;
    conds.push(
      or(
        like(users.id, pattern),
        like(users.email, pattern),
        like(users.phone, pattern),
        like(users.displayName, pattern),
      )!,
    );
  }
  if (filters.status && ["active", "suspended"].includes(filters.status)) {
    conds.push(eq(users.status, filters.status));
  }
  if (filters.plan) {
    conds.push(eq(subscriptionPlans.key, filters.plan.trim()));
  }
  const where = and(...conds);

  const rows = await db
    .select({
      id: users.id,
      phone: users.phone,
      email: users.email,
      displayName: users.displayName,
      status: users.status,
      suspendedReason: users.suspendedReason,
      lastActiveAt: users.lastActiveAt,
      createdAt: users.createdAt,
      deletionRequestedAt: users.deletionRequestedAt,
      planKey: subscriptionPlans.key,
      subscriptionStatus: subscriptions.status,
    })
    .from(users)
    .leftJoin(subscriptions, eq(subscriptions.userId, users.id))
    .leftJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptions.planId))
    .where(where)
    .orderBy(desc(users.createdAt))
    .limit(limit)
    .offset(offset);

  const [countRow] = await db
    .select({ count: sql<number>`count(*)` })
    .from(users)
    .leftJoin(subscriptions, eq(subscriptions.userId, users.id))
    .leftJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptions.planId))
    .where(where);

  return { users: rows.map(toAdminUser), total: countRow.count };
}

/** One admin-facing user row (no health data), or null when not found. */
export async function getAdminUser(userId: string): Promise<AdminUserRow | null> {
  const db = getDb();
  const [row] = await db
    .select({
      id: users.id,
      phone: users.phone,
      email: users.email,
      displayName: users.displayName,
      status: users.status,
      suspendedReason: users.suspendedReason,
      lastActiveAt: users.lastActiveAt,
      createdAt: users.createdAt,
      deletionRequestedAt: users.deletionRequestedAt,
      planKey: subscriptionPlans.key,
      subscriptionStatus: subscriptions.status,
    })
    .from(users)
    .leftJoin(subscriptions, eq(subscriptions.userId, users.id))
    .leftJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptions.planId))
    .where(and(eq(users.id, userId), sql`${users.deletedAt} IS NULL`))
    .limit(1);
  return row ? toAdminUser(row) : null;
}

/**
 * Health data for one user — gated on users.manage by the caller and always
 * audited. This is the only place admin health data is exposed.
 */
export async function getAdminUserHealthData(userId: string, actorUserId: string) {
  const db = getDb();
  const [profile] = await db.select().from(userProfiles).where(eq(userProfiles.userId, userId)).limit(1);
  const [goal] = await db.select().from(userGoals).where(eq(userGoals.userId, userId)).limit(1);
  const consents = await db
    .select({ key: userConsents.consentKey, grantedAt: userConsents.grantedAt, granted: userConsents.granted })
    .from(userConsents)
    .where(eq(userConsents.userId, userId));

  await writeAudit({
    actorUserId,
    action: "user.health_access",
    entityType: "user",
    entityId: userId,
    afterJson: {
      fields: [
        profile ? "profile" : null,
        goal ? "goals" : null,
        "consents",
      ].filter(Boolean),
    },
  });

  return {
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
          targetWeightKg: goal.targetWeightKg,
          activityLevel: goal.activityLevel,
          sessionsPerWeek: goal.sessionsPerWeek,
          goalKcal: goal.goalKcal,
        }
      : null,
    consents: consents.map((c) => ({ key: c.key, granted: c.granted, grantedAt: c.grantedAt ? new Date(c.grantedAt).toISOString() : null })),
  };
}

/** Activate or suspend a user. Suspension requires a reason; audited. */
export async function setAdminUserStatus(
  userId: string,
  input: { status: string; reason?: string | null },
  actorUserId: string,
) {
  const db = getDb();
  const status = input.status;
  if (!["active", "suspended"].includes(status)) {
    throw new AdminInputError("INVALID_STATUS", "وضعیت فقط active یا suspended می‌تواند باشد.");
  }
  if (status === "suspended" && !input.reason?.trim()) {
    throw new AdminInputError("REASON_REQUIRED", "برای تعلیق، دلیل الزامی است.");
  }

  const [user] = await db
    .select({ id: users.id, status: users.status, suspendedReason: users.suspendedReason })
    .from(users)
    .where(and(eq(users.id, userId), sql`${users.deletedAt} IS NULL`))
    .limit(1);
  if (!user) return null;

  const reason = status === "suspended" ? input.reason!.trim() : null;
  const before = { status: user.status, suspendedReason: user.suspendedReason };
  await db
    .update(users)
    .set({ status, suspendedReason: reason, updatedAt: new Date() })
    .where(eq(users.id, userId));

  await writeAudit({
    actorUserId,
    action: status === "suspended" ? "user.suspend" : "user.activate",
    entityType: "user",
    entityId: userId,
    beforeJson: before,
    afterJson: { status, suspendedReason: reason },
  });

  return { ok: true, status, suspendedReason: reason };
}

/** Assign (or change) a user's plan manually. Audited with before/after. */
export async function setAdminUserPlan(userId: string, planKey: string, actorUserId: string) {
  const db = getDb();
  const planKeyTrim = planKey.trim();
  const [plan] = await db
    .select({ id: subscriptionPlans.id, key: subscriptionPlans.key, isActive: subscriptionPlans.isActive })
    .from(subscriptionPlans)
    .where(eq(subscriptionPlans.key, planKeyTrim))
    .limit(1);
  if (!plan) throw new AdminInputError("PLAN_NOT_FOUND", "پلن ناموجود است.");
  if (!plan.isActive) throw new AdminInputError("PLAN_INACTIVE", "این پلن غیرفعال است.");

  const [user] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, userId), sql`${users.deletedAt} IS NULL`))
    .limit(1);
  if (!user) return null;

  const [existing] = await db
    .select({ id: subscriptions.id, planKey: subscriptionPlans.key })
    .from(subscriptions)
    .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptions.planId))
    .where(eq(subscriptions.userId, userId))
    .limit(1);

  const before = { planKey: existing?.planKey ?? null };
  if (existing) {
    await db
      .update(subscriptions)
      .set({
        planId: plan.id,
        manualGranted: true,
        grantedByAdminId: actorUserId,
        status: "active",
        updatedAt: new Date(),
      })
      .where(eq(subscriptions.id, existing.id));
  } else {
    await db
      .insert(subscriptions)
      .values({
        id: randomUUID(),
        userId,
        planId: plan.id,
        status: "active",
        manualGranted: true,
        grantedByAdminId: actorUserId,
        currentPeriodEnd: new Date(Date.now() + 30 * 24 * 3600 * 1000),
      });
  }

  await writeAudit({
    actorUserId,
    action: "user.plan_change",
    entityType: "user",
    entityId: userId,
    beforeJson: before,
    afterJson: { planKey: planKeyTrim, manualGranted: true },
  });

  return { ok: true, planKey: planKeyTrim };
}

/** Flag a deletion request (soft). The account itself is untouched. */
export async function requestUserDeletion(userId: string, reason: string, actorUserId: string) {
  const db = getDb();
  const [user] = await db
    .select({ id: users.id, deletionRequestedAt: users.deletionRequestedAt })
    .from(users)
    .where(and(eq(users.id, userId), sql`${users.deletedAt} IS NULL`))
    .limit(1);
  if (!user) return null;

  const before = { deletionRequestedAt: user.deletionRequestedAt };
  await db.update(users).set({ deletionRequestedAt: new Date() }).where(eq(users.id, userId));

  await writeAudit({
    actorUserId,
    action: "user.deletion_request",
    entityType: "user",
    entityId: userId,
    beforeJson: before,
    afterJson: { reason },
  });

  return { ok: true, deletionRequestedAt: new Date().toISOString() };
}

/**
 * Hard-delete an account and ALL of its dependent rows (health data,
 * subscriptions, content). Audited BEFORE the deletion so the record
 * survives — the actor column is nulled afterwards, never deleted.
 */
export async function deleteUserAccount(userId: string, actorUserId: string) {
  const db = getDb();
  const [user] = await db
    .select({ id: users.id, status: users.status, email: users.email })
    .from(users)
    .where(and(eq(users.id, userId), sql`${users.deletedAt} IS NULL`))
    .limit(1);
  if (!user) return null;

  await writeAudit({
    actorUserId,
    action: "user.delete",
    entityType: "user",
    entityId: userId,
    beforeJson: { status: user.status, email: user.email },
    afterJson: { permanentDelete: true },
  });

  db.transaction((tx) => {
    // keep the audit trail: null the actor, remove everything else
    tx.run(sql`UPDATE audit_logs SET actor_user_id = NULL WHERE actor_user_id = ${userId}`);
    // two-step children: remove rows that reference the user's
    // conversations / sessions / plans / habits through their parents
    const conversationIds = tx.all(sql`SELECT id FROM ai_conversations WHERE user_id = ${userId}`) as Array<{ id: string }>;
    for (const c of conversationIds) {
      tx.run(sql`DELETE FROM ai_messages WHERE conversation_id = ${c.id}`);
    }
    const sessionIds = tx.all(sql`SELECT id FROM workout_sessions WHERE user_id = ${userId}`) as Array<{ id: string }>;
    for (const sess of sessionIds) {
      tx.run(sql`DELETE FROM workout_sets WHERE workout_session_id = ${sess.id}`);
    }
    const planIds = tx.all(sql`SELECT id FROM workout_plans WHERE user_id = ${userId}`) as Array<{ id: string }>;
    for (const plan of planIds) {
      tx.run(sql`DELETE FROM workout_plan_exercises WHERE workout_plan_id = ${plan.id}`);
    }
    const habitIds = tx.all(sql`SELECT id FROM habits WHERE user_id = ${userId}`) as Array<{ id: string }>;
    for (const habit of habitIds) {
      tx.run(sql`DELETE FROM habit_completions WHERE habit_id = ${habit.id}`);
    }

    // meal_log_items have no user_id — they hang off the user's meal logs
    const mealLogIds = tx.all(sql`SELECT id FROM meal_logs WHERE user_id = ${userId}`) as Array<{ id: string }>;
    for (const mealLog of mealLogIds) {
      tx.run(sql`DELETE FROM meal_log_items WHERE meal_log_id = ${mealLog.id}`);
    }

    // user-owned food items are referenced by catalog tables without a
    // user_id — remove those references before deleting the items
    const foodItemIds = tx.all(sql`SELECT id FROM food_items WHERE owner_user_id = ${userId}`) as Array<{ id: string }>;
    for (const foodItem of foodItemIds) {
      for (const t of ["food_aliases", "food_nutrients", "food_portions", "packaged_products", "recipe_ingredients", "recipe_substitutes"]) {
        tx.run(sql`DELETE FROM ${sql.raw(t)} WHERE food_item_id = ${foodItem.id}`);
      }
    }
    // same for user-created recipes
    const recipeIds = tx.all(sql`SELECT id FROM recipes WHERE created_by_user_id = ${userId}`) as Array<{ id: string }>;
    for (const recipe of recipeIds) {
      for (const t of ["recipe_ingredients", "recipe_steps", "recipe_substitutes"]) {
        tx.run(sql`DELETE FROM ${sql.raw(t)} WHERE recipe_id = ${recipe.id}`);
      }
    }
    for (const { table, column } of USER_DEPENDENT_TABLES) {
      if (table === "ai_messages" || table === "workout_sets" || table === "workout_plan_exercises" || table === "habit_completions") continue;
      tx.run(sql`DELETE FROM ${sql.raw(table)} WHERE ${sql.raw(column)} = ${userId}`);
    }
    tx.run(sql`DELETE FROM users WHERE id = ${userId}`);
  });

  return { ok: true, deleted: true };
}

export interface AdminNotificationInput {
  userId?: string | null;
  audience?: string | null;
  titleFa: string;
  bodyFa: string;
  channel?: string | null;
}

/** Send a manual notification to one user or an audience. Audited. */
export async function sendAdminNotification(input: AdminNotificationInput, actorUserId: string) {
  const db = getDb();
  const titleFa = input.titleFa?.trim();
  const bodyFa = input.bodyFa?.trim();
  if (!titleFa || !bodyFa) {
    throw new AdminInputError("VALIDATION_ERROR", "عنوان و متن اعلان الزامی هستند.");
  }
  if (titleFa.length > 120) throw new AdminInputError("VALIDATION_ERROR", "عنوان حداکثر ۱۲۰ نویسه است.");
  if (bodyFa.length > 500) throw new AdminInputError("VALIDATION_ERROR", "متن اعلان حداکثر ۵۰۰ نویسه است.");

  const channel = input.channel ?? "inapp";
  if (!["inapp", "push", "sms"].includes(channel)) {
    throw new AdminInputError("VALIDATION_ERROR", "کانال اعلان نامعتبر است.");
  }

  if (input.userId) {
    const [user] = await db.select({ id: users.id }).from(users).where(eq(users.id, input.userId)).limit(1);
    if (!user) throw new AdminInputError("USER_NOT_FOUND", "کاربر گم‌شده است.");
  }

  const [notification] = await db
    .insert(notifications)
    .values({
      id: randomUUID(),
      userId: input.userId ?? null,
      audience: input.audience ?? (input.userId ? "manual_users" : "all"),
      titleFa,
      bodyFa,
      channel,
      status: "sent",
      sentAt: new Date(),
      createdByAdminId: actorUserId,
    })
    .returning({ id: notifications.id });

  await writeAudit({
    actorUserId,
    action: "notification.send",
    entityType: "notification",
    entityId: notification.id,
    afterJson: {
      userId: input.userId ?? null,
      audience: input.audience ?? (input.userId ? "manual_users" : "all"),
      channel,
    },
  });

  return { ok: true, notification: { id: notification.id, titleFa, bodyFa, channel, status: "sent" } };
}
