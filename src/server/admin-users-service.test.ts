/**
 * P6-T02 — admin user management service against a real migrated SQLite DB.
 * Covers listing/filtering, status changes, plan changes, deletion
 * (soft + hard, including all dependent rows), audited health access, and
 * manual notifications.
 */
import { beforeAll, describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "@/data/schema";
import {
  AdminInputError,
  deleteUserAccount,
  getAdminUser,
  getAdminUserHealthData,
  listAdminUsers,
  requestUserDeletion,
  sendAdminNotification,
  setAdminUserPlan,
  setAdminUserStatus,
} from "@/server/admin-users-service";
import { listAuditLogs } from "@/server/admin-audit";
import { PLANS, PERMISSIONS, ROLES, ROLE_PERMISSIONS } from "@/data/seed-data";

const dbPath = path.join(os.tmpdir(), `health-p6t02-users-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

let db: ReturnType<typeof drizzle<typeof schema>>;
let sqlite: Database.Database;

beforeAll(async () => {
  delete (globalThis as unknown as { __db?: unknown }).__db;
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });

  await db.insert(schema.adminRoles).values(
    ROLES.map((r) => ({ id: r.id, key: r.key, nameFa: r.nameFa, description: r.description, isSystem: r.isSystem })),
  );
  await db.insert(schema.adminPermissions).values(
    PERMISSIONS.map((p) => ({ id: p.id, key: p.key, description: p.description })),
  );
  const entries: Array<{ roleId: string; permissionId: string }> = [];
  for (const role of ROLES) {
    for (const permKey of ROLE_PERMISSIONS[role.key] ?? []) {
      const perm = PERMISSIONS.find((p) => p.key === permKey)!;
      entries.push({ roleId: role.id, permissionId: perm.id });
    }
  }
  await db.insert(schema.adminRolePermissions).values(entries);
  await db.insert(schema.subscriptionPlans).values(
    PLANS.map((p) => ({ id: p.id, key: p.key, nameFa: p.nameFa, limitsJson: p.limitsJson, sortOrder: p.sortOrder, isActive: p.isActive })),
  );

  // users: one premium, one suspended, one plain free
  await db.insert(schema.users).values([
    { id: "u-list-1", email: "list1@example.com", displayName: "علی رضایی", phone: "+989120000001", status: "active" },
    { id: "u-list-2", email: "list2@example.com", displayName: "مریم شیرازی", phone: "+989120000002", status: "suspended", suspendedReason: "تخلف" },
    { id: "u-list-3", email: "list3@example.com", displayName: "سارا احمدی", phone: "+989120000003", status: "active" },
    { id: "u-deleted", email: "gone@example.com", status: "active", deletedAt: new Date() },
  ]);
  await db.insert(schema.subscriptions).values([
    { id: "sub-1", userId: "u-list-1", planId: "plan_premium", status: "active", currentPeriodEnd: new Date(Date.now() + 86400000) },
  ]);
});

describe("listAdminUsers", () => {
  it("lists non-deleted users with plan info", async () => {
    const { users, total } = await listAdminUsers({});
    expect(total).toBe(3);
    expect(users.map((u) => u.id).sort()).toEqual(["u-list-1", "u-list-2", "u-list-3"]);
    const premium = users.find((u) => u.id === "u-list-1")!;
    expect(premium.planKey).toBe("premium");
    expect(premium.subscriptionStatus).toBe("active");
  });

  it("filters by search across id/email/phone/displayName", async () => {
    const byEmail = await listAdminUsers({ search: "list2@" });
    expect(byEmail.users.map((u) => u.id)).toEqual(["u-list-2"]);
    const byPhone = await listAdminUsers({ search: "+989120000003" });
    expect(byPhone.users.map((u) => u.id)).toEqual(["u-list-3"]);
    const byName = await listAdminUsers({ search: "شیرازی" });
    expect(byName.users.map((u) => u.id)).toEqual(["u-list-2"]);
    const none = await listAdminUsers({ search: "nobody-here" });
    expect(none.users.length).toBe(0);
  });

  it("filters by status and plan", async () => {
    const suspended = await listAdminUsers({ status: "suspended" });
    expect(suspended.users.map((u) => u.id)).toEqual(["u-list-2"]);
    const byPlan = await listAdminUsers({ plan: "premium" });
    expect(byPlan.users.map((u) => u.id)).toEqual(["u-list-1"]);
  });

  it("paginates", async () => {
    const page = await listAdminUsers({ limit: 2, offset: 2 });
    expect(page.users.length).toBe(1);
  });
});

describe("getAdminUser", () => {
  it("returns the admin-facing row without health data", async () => {
    const user = await getAdminUser("u-list-1");
    expect(user?.email).toBe("list1@example.com");
    expect(user?.status).toBe("active");
  });

  it("returns null for deleted or missing users", async () => {
    expect(await getAdminUser("u-deleted")).toBeNull();
    expect(await getAdminUser("no-such-user")).toBeNull();
  });
});

describe("setAdminUserStatus", () => {
  it("suspends with a reason and audits before/after", async () => {
    const result = await setAdminUserStatus("u-list-3", { status: "suspended", reason: " reports spam" }, "actor-admin");
    expect(result?.status).toBe("suspended");
    const user = await getAdminUser("u-list-3");
    expect(user?.suspendedReason).toContain("reports spam");

    const logs = await listAuditLogs(["security.audit.view"], { action: "user.suspend" });
    const entry = logs.find((l) => l.entityId === "u-list-3");
    expect(entry?.beforeJson).toEqual({ status: "active", suspendedReason: null });
    expect(entry?.afterJson).toMatchObject({ status: "suspended" });
  });

  it("activates again and clears the reason", async () => {
    await setAdminUserStatus("u-list-3", { status: "suspended", reason: "تخلف" }, "actor-admin");
    const result = await setAdminUserStatus("u-list-3", { status: "active" }, "actor-admin");
    expect(result?.status).toBe("active");
    expect(result?.suspendedReason).toBeNull();
  });

  it("rejects suspension without a reason", async () => {
    await expect(setAdminUserStatus("u-list-3", { status: "suspended" }, "actor-admin")).rejects.toBeInstanceOf(AdminInputError);
  });

  it("rejects invalid statuses", async () => {
    await expect(setAdminUserStatus("u-list-3", { status: "deleted" }, "actor-admin")).rejects.toThrow();
  });
});

describe("setAdminUserPlan", () => {
  it("grants a plan and audits the change", async () => {
    const result = await setAdminUserPlan("u-list-3", "pro", "actor-admin");
    expect(result?.planKey).toBe("pro");
    const user = await getAdminUser("u-list-3");
    expect(user?.planKey).toBe("pro");
    const logs = await listAuditLogs(["security.audit.view"], { action: "user.plan_change" });
    const entry = logs.find((l) => l.entityId === "u-list-3");
    expect(entry?.beforeJson).toEqual({ planKey: null });
    expect(entry?.afterJson).toMatchObject({ planKey: "pro", manualGranted: true });
  });

  it("changes an existing plan and records before/after", async () => {
    const result = await setAdminUserPlan("u-list-1", "free", "actor-admin");
    expect(result?.planKey).toBe("free");
    const logs = await listAuditLogs(["security.audit.view"], { action: "user.plan_change" });
    const entry = logs.find((l) => l.entityId === "u-list-1");
    expect(entry?.beforeJson).toEqual({ planKey: "premium" });
    expect(entry?.afterJson).toMatchObject({ planKey: "free" });
  });

  it("rejects unknown or inactive plans", async () => {
    await expect(setAdminUserPlan("u-list-3", "nope", "actor-admin")).rejects.toBeInstanceOf(AdminInputError);
  });
});

describe("deletion", () => {
  it("requestUserDeletion flags the account softly", async () => {
    const result = await requestUserDeletion("u-list-2", "از طرف کاربر", "actor-admin");
    expect(result?.deletionRequestedAt).toBeTruthy();
    const user = await getAdminUser("u-list-2");
    expect(user?.deletionRequestedAt).toBeTruthy();
    const logs = await listAuditLogs(["security.audit.view"], { action: "user.deletion_request" });
    expect(logs.some((l) => l.entityId === "u-list-2")).toBe(true);
  });

  it("deleteUserAccount removes the user and ALL dependent rows", async () => {
    // populate dependent rows
    await db.insert(schema.exercises).values({ id: "ex-1", nameFa: "ولوپوشک", category: "strength", primaryMuscle: "chest", difficulty: "beginner" });
    await db.insert(schema.userProfiles).values({ id: "p-1", userId: "u-list-3", sexForFormula: "male", birthDate: "1990-01-01", heightCm: 175, activityLevel: "light" });
    await db.insert(schema.userGoals).values({ id: "g-1", userId: "u-list-3", goalType: "lose", activityLevel: "light", goalKcal: 2000 });
    await db.insert(schema.userConsents).values({ id: "c-1", userId: "u-list-3", consentKey: "health_data", granted: true, grantedAt: new Date() });
    await db.insert(schema.subscriptions).values({ id: "sub-3", userId: "u-list-3", planId: "plan_free", status: "active", currentPeriodEnd: new Date() });
    await db.insert(schema.aiUsageLogs).values({ id: "l-3", userId: "u-list-3", feature: "chat", provider: "openai", model: "m", costMicroUsd: 5, status: "ok" });
    await db.insert(schema.aiConversations).values({ id: "conv-3", userId: "u-list-3" });
    await db.insert(schema.aiMessages).values({ id: "m-3", conversationId: "conv-3", role: "user" });
    await db.insert(schema.workoutPlans).values({ id: "wp-3", userId: "u-list-3", titleFa: "برنامه" });
    await db.insert(schema.workoutPlanExercises).values({ id: "wpe-3", workoutPlanId: "wp-3", exerciseId: "ex-1", weekDayCode: "sat" });
    await db.insert(schema.workoutSessions).values({ id: "ws-3", userId: "u-list-3", workoutPlanId: "wp-3", startedAt: new Date() });
    await db.insert(schema.workoutSets).values({ id: "wset-3", workoutSessionId: "ws-3", exerciseId: "ex-1", setOrder: 1 });
    await db.insert(schema.habits).values({ id: "hab-3", userId: "u-list-3", title: "آب" });
    await db.insert(schema.habitCompletions).values({ id: "hc-3", habitId: "hab-3", userId: "u-list-3", completedDate: "2026-12-27" });
    await db.insert(schema.notifications).values({ id: "n-3", userId: "u-list-3", titleFa: "t", bodyFa: "b" });

    const result = await deleteUserAccount("u-list-3", "actor-admin");
    expect(result?.deleted).toBe(true);

    const tables = [
      "users", "user_profiles", "user_goals", "user_consents", "subscriptions",
      "ai_usage_logs", "ai_conversations", "ai_messages", "workout_plans",
      "workout_plan_exercises", "workout_sessions", "workout_sets",
      "habits", "habit_completions", "notifications",
    ];
    for (const t of tables) {
      const cond =
        t === "users" ? "id = 'u-list-3'" :
        t === "ai_messages" ? "conversation_id = 'conv-3'" :
        t === "workout_sets" ? "workout_session_id = 'ws-3'" :
        t === "workout_plan_exercises" ? "workout_plan_id = 'wp-3'" :
        t === "habit_completions" ? "habit_id = 'hab-3'" :
        "user_id = 'u-list-3'";
      const c = sqlite.prepare(`SELECT COUNT(*) AS c FROM ${t} WHERE ${cond}`).get() as { c: number };
      expect(c.c, `table ${t} still has rows`).toBe(0);
    }

    // the audit trail survives, with the actor nulled
    const audit = sqlite.prepare("SELECT COUNT(*) AS c FROM audit_logs WHERE entity_id = 'u-list-3' AND action = 'user.delete'").get() as { c: number };
    expect(audit.c).toBe(1);
    const actor = sqlite.prepare("SELECT actor_user_id FROM audit_logs WHERE entity_id = 'u-list-3' AND action = 'user.delete'").get() as { actor_user_id: string | null };
    expect(actor.actor_user_id).toBeNull();
  });

  it("returns null for missing users", async () => {
    expect(await deleteUserAccount("no-such-user", "actor-admin")).toBeNull();
    expect(await requestUserDeletion("no-such-user", "r", "actor-admin")).toBeNull();
  });
});

describe("health data access", () => {
  it("returns profile/goals/consents and writes an audit entry", async () => {
    const health = await getAdminUserHealthData("u-list-1", "actor-admin");
    expect(health.profile).toBeNull();
    expect(health.goal).toBeNull();
    expect(Array.isArray(health.consents)).toBe(true);
    const logs = await listAuditLogs(["security.audit.view"], { action: "user.health_access" });
    expect(logs.some((l) => l.entityId === "u-list-1")).toBe(true);
  });
});

describe("sendAdminNotification", () => {
  it("sends to one user with the manual_users audience", async () => {
    const result = await sendAdminNotification(
      { userId: "u-list-1", titleFa: "سلام", bodyFa: "متن اعلان" },
      "actor-admin",
    );
    expect(result.notification.status).toBe("sent");
    const row = sqlite.prepare("SELECT audience, status, sent_at FROM notifications WHERE id = ?").get(result.notification.id) as { audience: string; status: string; sent_at: number };
    expect(row.audience).toBe("manual_users");
    expect(row.status).toBe("sent");
    expect(row.sent_at).toBeTruthy();
  });

  it("broadcasts to all without a user", async () => {
    const result = await sendAdminNotification(
      { titleFa: "اعلان عمومی", bodyFa: "متن" },
      "actor-admin",
    );
    const row = sqlite.prepare("SELECT audience FROM notifications WHERE id = ?").get(result.notification.id) as { audience: string };
    expect(row.audience).toBe("all");
  });

  it("validates input", async () => {
    await expect(sendAdminNotification({ titleFa: "", bodyFa: "x" }, "actor-admin")).rejects.toBeInstanceOf(AdminInputError);
    await expect(sendAdminNotification({ titleFa: "t", bodyFa: "x".repeat(501) }, "actor-admin")).rejects.toBeInstanceOf(AdminInputError);
    await expect(sendAdminNotification({ titleFa: "t", bodyFa: "x", channel: "carrier-pigeon" }, "actor-admin")).rejects.toBeInstanceOf(AdminInputError);
    await expect(sendAdminNotification({ titleFa: "t", bodyFa: "x", userId: "ghost-user" }, "actor-admin")).rejects.toBeInstanceOf(AdminInputError);
  });
});
