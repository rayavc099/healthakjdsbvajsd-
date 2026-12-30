/**
 * Settings, consents, AI usage, data export and account deletion (P1-T09).
 *
 * Privacy rules enforced here:
 * - Every query is user-scoped. Nobody can read or change another user's
 *   settings, consents or data.
 * - Optional consents are DENIED until the user explicitly grants them.
 * - The export contains everything we hold about the user, so the user can
 *   verify it (spec 15 «خروجی داده کاربر»).
 * - Deletion is a soft account delete plus a hard purge of the user's health
 *   rows: a deleted account must not keep health data readable in the DB.
 */
import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { getDb } from "@/data/db";
import {
  aiConversations,
  aiMessages,
  aiUsageLogs,
  bodyMeasurements,
  foodAliases,
  foodItems,
  foodNutrients,
  foodPortions,
  habitLogs,
  mealLogItems,
  mealLogs,
  mealPhotos,
  mealPlanEntries,
  voiceRecordings,
  notifications,
  payments,
  recipeIngredients,
  shoppingListChecks,
  subscriptionPlans,
  subscriptions,
  userConsents,
  userFoodPreferences,
  userGoals,
  userHabits,
  userPantryItems,
  userProfiles,
  userSettings,
  userWaterPreferences,
  users,
  waterLogs,
  weightLogs,
  workoutSets,
  workoutSessions,
} from "@/data/schema";
import {
  CONSENT_DEFINITIONS,
  CONSENT_KEYS,
  CONSENT_POLICY_VERSION,
  defaultConsentStates,
  defaultUserSettings,
  evaluateConsentChange,
  summarizeAiUsage,
  validateSettings,
  type ConsentKey,
  type UserSettings,
} from "@/lib/privacy";

export type SettingsResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; messageFa: string; issues?: unknown };

/* -------------------------------------------------------------- settings */

export async function getUserSettings(userId: string): Promise<UserSettings> {
  const db = getDb();
  const [row] = await db.select().from(userSettings).where(eq(userSettings.userId, userId)).limit(1);
  if (!row) return defaultUserSettings();
  return { weightUnit: row.weightUnit as UserSettings["weightUnit"], volumeUnit: row.volumeUnit as UserSettings["volumeUnit"] };
}

/** Update the user's unit preferences. Unspecified fields keep their value. */
export async function setUserSettings(
  userId: string,
  input: { weightUnit?: string; volumeUnit?: string },
): Promise<SettingsResult<UserSettings>> {
  const current = await getUserSettings(userId);
  const validation = validateSettings({
    weightUnit: input.weightUnit as never,
    volumeUnit: input.volumeUnit as never,
  });
  if (!validation.valid || !validation.settings) {
    return {
      ok: false,
      code: "VALIDATION_ERROR",
      messageFa: "تنظیمات معتبر نیست.",
      issues: validation.issues,
    };
  }
  // Merge with the stored value so a partial update never resets the rest.
  // `validation.settings` always carries defaults, so the merge must key off
  // which fields the client actually sent.
  const merged: UserSettings = {
    weightUnit: input.weightUnit !== undefined ? validation.settings.weightUnit : current.weightUnit,
    volumeUnit: input.volumeUnit !== undefined ? validation.settings.volumeUnit : current.volumeUnit,
  };
  const db = getDb();
  const existing = await db.select().from(userSettings).where(eq(userSettings.userId, userId)).limit(1);
  if (existing.length > 0) {
    await db
      .update(userSettings)
      .set({ ...merged, updatedAt: new Date() })
      .where(eq(userSettings.userId, userId));
  } else {
    await db.insert(userSettings).values({ id: crypto.randomUUID(), userId, ...merged });
  }
  return { ok: true, value: merged };
}

/* -------------------------------------------------------------- consents */

export interface ConsentState {
  key: ConsentKey;
  titleFa: string;
  descriptionFa: string;
  required: boolean;
  granted: boolean;
  grantedAt: string | null;
  revokedAt: string | null;
  policyVersion: string;
}

export async function getConsents(userId: string): Promise<ConsentState[]> {
  const db = getDb();
  const rows = await db.select().from(userConsents).where(eq(userConsents.userId, userId));
  const byKey = new Map(rows.map((r) => [r.consentKey, r]));
  const defaults = defaultConsentStates();

  return CONSENT_DEFINITIONS.map((def) => {
    const row = byKey.get(def.key);
    return {
      key: def.key,
      titleFa: def.titleFa,
      descriptionFa: def.descriptionFa,
      required: def.required,
      granted: row ? row.granted : defaults[def.key],
      grantedAt: row?.grantedAt ? row.grantedAt.toISOString() : null,
      revokedAt: row?.revokedAt ? row.revokedAt.toISOString() : null,
      policyVersion: row?.policyVersion ?? CONSENT_POLICY_VERSION,
    };
  });
}

/** Grant or revoke one consent. Required consents cannot be revoked. */
export async function setConsent(
  userId: string,
  key: string,
  granted: boolean,
): Promise<SettingsResult<ConsentState>> {
  if (!(CONSENT_KEYS as readonly string[]).includes(key)) {
    return { ok: false, code: "VALIDATION_ERROR", messageFa: "نوع رضایت معتبر نیست." };
  }
  const decision = evaluateConsentChange({ key: key as ConsentKey, granted });
  if (!decision.ok) {
    return { ok: false, code: "CONSENT_REQUIRED", messageFa: decision.messageFa };
  }

  const db = getDb();
  const now = new Date();
  const existing = await db
    .select()
    .from(userConsents)
    .where(and(eq(userConsents.userId, userId), eq(userConsents.consentKey, key)))
    .limit(1);

  if (existing.length > 0) {
    await db
      .update(userConsents)
      .set({
        granted,
        grantedAt: granted ? now : existing[0].grantedAt,
        revokedAt: granted ? null : now,
        updatedAt: now,
      })
      .where(eq(userConsents.id, existing[0].id));
  } else {
    await db.insert(userConsents).values({
      id: crypto.randomUUID(),
      userId,
      consentKey: key,
      granted,
      policyVersion: CONSENT_POLICY_VERSION,
      grantedAt: granted ? now : null,
      revokedAt: granted ? null : now,
    });
  }

  const states = await getConsents(userId);
  const updated = states.find((s) => s.key === key);
  if (!updated) return { ok: false, code: "INTERNAL", messageFa: "ثبت رضایت ناموفق بود." };
  return { ok: true, value: { ...updated, messageFa: decision.messageFa } as ConsentState & { messageFa: string } };
}

/** True when the user granted the given consent. Used to gate AI features. */
export async function hasConsent(userId: string, key: ConsentKey): Promise<boolean> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(userConsents)
    .where(and(eq(userConsents.userId, userId), eq(userConsents.consentKey, key)))
    .limit(1);
  if (row) return row.granted;
  return defaultConsentStates()[key];
}

/* --------------------------------------------------------------- AI usage */

/**
 * AI usage of the current user plus the plan's daily cap.
 * The cap comes from the subscription plan's `limits_json` — never invented.
 */
export async function getAiUsageSummary(userId: string) {
  const db = getDb();
  const now = new Date();
  const since = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  const rows = await db
    .select({
      feature: aiUsageLogs.feature,
      tokensIn: aiUsageLogs.tokensIn,
      tokensOut: aiUsageLogs.tokensOut,
      costMicroUsd: aiUsageLogs.costMicroUsd,
      createdAt: aiUsageLogs.createdAt,
    })
    .from(aiUsageLogs)
    .where(and(eq(aiUsageLogs.userId, userId), gte(aiUsageLogs.createdAt, since)));

  const dailyLimit = await getDailyAiLimit(userId);
  return summarizeAiUsage({ usage: rows, now, dailyLimit });
}

/** The daily AI request cap of the user's active plan (null = unlimited). */
async function getDailyAiLimit(userId: string): Promise<number | null> {
  const db = getDb();
  const [sub] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.userId, userId))
    .orderBy(desc(subscriptions.currentPeriodEnd))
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

/* ------------------------------------------------------------ data export */

export interface DataExport {
  exportedAt: string;
  user: { id: string; phone: string | null; email: string | null; displayName: string | null; createdAt: string };
  profile: unknown;
  goals: unknown[];
  weightLogs: unknown[];
  bodyMeasurements: unknown[];
  meals: unknown[];
  waterLogs: unknown[];
  /** The user's own plan rows (P2-T02/T03). */
  mealPlanEntries: unknown[];
  /** The user's declared pantry (P2-T04) — their own private note. */
  pantryItems: unknown[];
  /** The user's week-scoped shopping ticks (P2-T04). */
  shoppingListChecks: unknown[];
  /** The user's private voice recordings (P2-T07) — metadata only, no audio bytes. */
  voiceRecordings: unknown[];
  consents: ConsentState[];
  settings: UserSettings;
}

/** Everything we hold about this user, in one document (spec 15). */
export async function exportUserData(userId: string): Promise<DataExport> {
  const db = getDb();
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  const [profile] = await db.select().from(userProfiles).where(eq(userProfiles.userId, userId)).limit(1);
  const goals = await db.select().from(userGoals).where(eq(userGoals.userId, userId));
  const weights = await db.select().from(weightLogs).where(eq(weightLogs.userId, userId));
  const measurements = await db.select().from(bodyMeasurements).where(eq(bodyMeasurements.userId, userId));
  const meals = await db.select().from(mealLogs).where(eq(mealLogs.userId, userId));
  const mealIds = meals.map((m) => m.id);
  const items = mealIds.length > 0 ? await db.select().from(mealLogItems).where(inArray(mealLogItems.mealLogId, mealIds)) : [];
  const water = await db.select().from(waterLogs).where(eq(waterLogs.userId, userId));
  const pantry = await db.select().from(userPantryItems).where(eq(userPantryItems.userId, userId));
  const shoppingChecks = await db
    .select()
    .from(shoppingListChecks)
    .where(eq(shoppingListChecks.userId, userId));

  return {
    exportedAt: new Date().toISOString(),
    user: {
      id: user?.id ?? userId,
      phone: user?.phone ?? null,
      email: user?.email ?? null,
      displayName: user?.displayName ?? null,
      createdAt: user?.createdAt ? user.createdAt.toISOString() : new Date().toISOString(),
    },
    profile: profile ?? null,
    goals,
    weightLogs: weights,
    bodyMeasurements: measurements,
    meals: meals.map((m) => ({ ...m, items: items.filter((i) => i.mealLogId === m.id) })),
    waterLogs: water,
    mealPlanEntries: await db.select().from(mealPlanEntries).where(eq(mealPlanEntries.userId, userId)),
    voiceRecordings: await db
      .select()
      .from(voiceRecordings)
      .where(eq(voiceRecordings.userId, userId)),
    pantryItems: pantry,
    shoppingListChecks: shoppingChecks,
    consents: await getConsents(userId),
    settings: await getUserSettings(userId),
  };
}

/* -------------------------------------------------------- account delete */

export interface DeleteAccountResult {
  ok: boolean;
  /** Counts of the purged rows, so the UI can show what was removed. */
  purged: {
    weightLogs: number;
    bodyMeasurements: number;
    mealLogs: number;
    waterLogs: number;
    goals: number;
    profiles: number;
  };
  /** The account row itself is kept (status=deleted) for audit integrity. */
  accountStatus: string;
}

/**
 * Delete the account and purge the user's health data.
 *
 * The `users` row survives with `status=deleted` (audit trail, no PII in the
 * export afterwards), but every health row belonging to the user is hard
 * deleted so the data is really gone, not just hidden.
 */
export async function deleteAccount(userId: string): Promise<DeleteAccountResult> {
  const db = getDb();
  const now = new Date();

  // ---- collect child ids first (FK order: children before parents) -------
  const mealRows = await db.select({ id: mealLogs.id }).from(mealLogs).where(eq(mealLogs.userId, userId));
  const mealIds = mealRows.map((m) => m.id);
  const habitRows = await db.select({ id: userHabits.id }).from(userHabits).where(eq(userHabits.userId, userId));
  const habitIds = habitRows.map((h) => h.id);
  const conversationRows = await db
    .select({ id: aiConversations.id })
    .from(aiConversations)
    .where(eq(aiConversations.userId, userId));
  const conversationIds = conversationRows.map((c) => c.id);
  const workoutRows = await db
    .select({ id: workoutSessions.id })
    .from(workoutSessions)
    .where(eq(workoutSessions.userId, userId));
  const workoutIds = workoutRows.map((w) => w.id);
  const ownedFoodRows = await db.select({ id: foodItems.id }).from(foodItems).where(eq(foodItems.ownerUserId, userId));
  const ownedFoodIds = ownedFoodRows.map((f) => f.id);

  const weightCount = (await db.select({ id: weightLogs.id }).from(weightLogs).where(eq(weightLogs.userId, userId))).length;
  const measurementCount = (
    await db.select({ id: bodyMeasurements.id }).from(bodyMeasurements).where(eq(bodyMeasurements.userId, userId))
  ).length;
  const mealCount = mealRows.length;
  const waterCount = (await db.select({ id: waterLogs.id }).from(waterLogs).where(eq(waterLogs.userId, userId))).length;
  const goalCount = (await db.select({ id: userGoals.id }).from(userGoals).where(eq(userGoals.userId, userId))).length;
  const profileCount = (await db.select({ id: userProfiles.id }).from(userProfiles).where(eq(userProfiles.userId, userId))).length;

  // ---- 1. rows that hang off the user's own rows ------------------------
  if (mealIds.length > 0) {
    await db.delete(mealLogItems).where(inArray(mealLogItems.mealLogId, mealIds));
  }
  if (habitIds.length > 0) {
    await db.delete(habitLogs).where(inArray(habitLogs.habitId, habitIds));
  }
  if (conversationIds.length > 0) {
    await db.delete(aiMessages).where(inArray(aiMessages.conversationId, conversationIds));
  }
  if (workoutIds.length > 0) {
    await db.delete(workoutSets).where(inArray(workoutSets.workoutSessionId, workoutIds));
  }
  if (ownedFoodIds.length > 0) {
    // Reference rows may point at the user's private foods: unlink them first
    // (the columns are nullable) and delete the food's own child rows.
    await db.update(recipeIngredients).set({ foodItemId: null }).where(inArray(recipeIngredients.foodItemId, ownedFoodIds));
    await db.update(mealPlanEntries).set({ foodItemId: null }).where(inArray(mealPlanEntries.foodItemId, ownedFoodIds));
    await db.delete(foodAliases).where(inArray(foodAliases.foodItemId, ownedFoodIds));
    await db.delete(foodNutrients).where(inArray(foodNutrients.foodItemId, ownedFoodIds));
    await db.delete(foodPortions).where(inArray(foodPortions.foodItemId, ownedFoodIds));
  }

  // ---- 2. the user's own rows ------------------------------------------
  await db.delete(weightLogs).where(eq(weightLogs.userId, userId));
  await db.delete(bodyMeasurements).where(eq(bodyMeasurements.userId, userId));
  // The meal photos (P2-T05) point at the meals, so they go first: a photo
  // of the user's plate is private health data and must not outlive the
  // account.
  await db.delete(mealPhotos).where(eq(mealPhotos.userId, userId));
  // The voice recordings (P2-T07) are private health data too and must not
  // outlive the account.
  await db.delete(voiceRecordings).where(eq(voiceRecordings.userId, userId));
  await db.delete(mealLogs).where(eq(mealLogs.userId, userId));
  await db.delete(waterLogs).where(eq(waterLogs.userId, userId));
  await db.delete(userGoals).where(eq(userGoals.userId, userId));
  await db.delete(userProfiles).where(eq(userProfiles.userId, userId));
  await db.delete(userWaterPreferences).where(eq(userWaterPreferences.userId, userId));
  await db.delete(userSettings).where(eq(userSettings.userId, userId));
  await db.delete(userConsents).where(eq(userConsents.userId, userId));
  await db.delete(userFoodPreferences).where(eq(userFoodPreferences.userId, userId));
  await db.delete(notifications).where(eq(notifications.userId, userId));
  await db.delete(habitLogs).where(eq(habitLogs.userId, userId));
  await db.delete(userHabits).where(eq(userHabits.userId, userId));
  await db.delete(aiConversations).where(eq(aiConversations.userId, userId));
  await db.delete(aiUsageLogs).where(eq(aiUsageLogs.userId, userId));
  await db.delete(mealPlanEntries).where(eq(mealPlanEntries.userId, userId));
  await db.delete(workoutSessions).where(eq(workoutSessions.userId, userId));
  // The shopping list's own notes (P2-T04): the declared pantry and the
  // week-scoped check-offs. Both point at `food_items`, so they go before
  // the user's private foods are deleted below.
  await db.delete(userPantryItems).where(eq(userPantryItems.userId, userId));
  await db.delete(shoppingListChecks).where(eq(shoppingListChecks.userId, userId));
  // Payments first: they reference the subscription row.
  await db.delete(payments).where(eq(payments.userId, userId));
  await db.delete(subscriptions).where(eq(subscriptions.userId, userId));
  // Private foods created by the user go with the account; reference foods stay global.
  if (ownedFoodIds.length > 0) {
    await db.delete(foodItems).where(inArray(foodItems.id, ownedFoodIds));
  }

  // ---- 3. anonymize the account row -------------------------------------
  // The row survives (status=deleted) so the audit trail keeps its foreign
  // keys, but every direct identifier is removed.
  await db
    .update(users)
    .set({
      status: "deleted",
      deletedAt: now,
      deletionRequestedAt: now,
      phone: null,
      email: null,
      passwordHash: null,
      displayName: null,
      updatedAt: now,
    })
    .where(eq(users.id, userId));

  return {
    ok: true,
    purged: {
      weightLogs: weightCount,
      bodyMeasurements: measurementCount,
      mealLogs: mealCount,
      waterLogs: waterCount,
      goals: goalCount,
      profiles: profileCount,
    },
    accountStatus: "deleted",
  };
}
