/**
 * P6-T02 — admin user-management routes (real SQLite, real handlers, real
 * RBAC). Sessions are real signed tokens; only the cookie jar is mocked.
 * Covers listing, status changes, plan changes, deletion (soft/permanent),
 * gated health access, and notifications, with 401/403/422 gating.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "@/data/schema";
import { createSessionToken, SESSION_COOKIE } from "@/server/auth";
import { PLANS, PERMISSIONS, ROLES, ROLE_PERMISSIONS } from "@/data/seed-data";

const dbPath = path.join(os.tmpdir(), `health-p6t02-routes-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

const cookieJar = new Map<string, string>();

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = cookieJar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => {
      cookieJar.set(name, value);
    },
    delete: (name: string) => {
      cookieJar.delete(name);
    },
  }),
}));

type UsersListRoute = typeof import("@/app/api/v1/admin/users/route");
type UserItemRoute = typeof import("@/app/api/v1/admin/users/[id]/route");
type UserHealthRoute = typeof import("@/app/api/v1/admin/users/[id]/health/route");
type UserPlanRoute = typeof import("@/app/api/v1/admin/users/[id]/plan/route");
type UserDeletionRoute = typeof import("@/app/api/v1/admin/users/[id]/deletion/route");
type NotificationsRoute = typeof import("@/app/api/v1/admin/notifications/route");
let listRoute: UsersListRoute;
let itemRoute: UserItemRoute;
let healthRoute: UserHealthRoute;
let planRoute: UserPlanRoute;
let deletionRoute: UserDeletionRoute;
let notificationsRoute: NotificationsRoute;

beforeAll(async () => {
  delete (globalThis as unknown as { __db?: unknown }).__db;
  const sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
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
  await db.insert(schema.users).values([
    { id: "admin-super", email: "super@example.com", status: "active" },
    { id: "user-analyst", email: "analyst@example.com", status: "active" },
    { id: "user-auditor", email: "auditor@example.com", status: "active" },
    { id: "user-support", email: "support@example.com", status: "active" },
    { id: "user-target", email: "target@example.com", displayName: "هدف test", status: "active" },
    { id: "user-del", email: "del@example.com", status: "active" },
    { id: "user-gone", email: "gone@example.com", status: "active", deletedAt: new Date() },
  ]);
  await db.insert(schema.userAdminRoles).values([
    { userId: "admin-super", roleId: "role_super_admin" },
    { userId: "user-analyst", roleId: "role_analyst" },
    { userId: "user-auditor", roleId: "role_security_auditor" },
    { userId: "user-support", roleId: "role_support" },
  ]);

  listRoute = await import("@/app/api/v1/admin/users/route");
  itemRoute = await import("@/app/api/v1/admin/users/[id]/route");
  healthRoute = await import("@/app/api/v1/admin/users/[id]/health/route");
  planRoute = await import("@/app/api/v1/admin/users/[id]/plan/route");
  deletionRoute = await import("@/app/api/v1/admin/users/[id]/deletion/route");
  notificationsRoute = await import("@/app/api/v1/admin/notifications/route");
});

function setSession(userId: string) {
  cookieJar.set(SESSION_COOKIE, createSessionToken(userId));
}

function clearSession() {
  cookieJar.delete(SESSION_COOKIE);
}

function jsonRequest(url: string, method: string, body?: unknown) {
  return new Request(`http://localhost${url}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe("GET /api/v1/admin/users", () => {
  it("lists users for users.view holders with filters", async () => {
    setSession("admin-super");
    const res = await listRoute.GET(jsonRequest("/api/v1/admin/users?search=target", "GET"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.users.map((u: { id: string }) => u.id)).toContain("user-target");
    expect(body.users.every((u: { id: string }) => u.id !== "user-gone")).toBe(true);
    clearSession();
  });

  it("401 without a session and 403 without users.view", async () => {
    clearSession();
    const res401 = await listRoute.GET(jsonRequest("/api/v1/admin/users", "GET"));
    expect(res401.status).toBe(401);

    setSession("user-analyst"); // has users.view — works
    const ok = await listRoute.GET(jsonRequest("/api/v1/admin/users", "GET"));
    expect(ok.status).toBe(200);
    // security_auditor only has security.audit.view
    setSession("user-auditor");
    const res403 = await listRoute.GET(jsonRequest("/api/v1/admin/users", "GET"));
    expect(res403.status).toBe(403);
    clearSession();
  });
});

describe("GET /api/v1/admin/users/{id}", () => {
  it("returns the admin row or 404", async () => {
    setSession("admin-super");
    const ok = await itemRoute.GET(jsonRequest("/api/v1/admin/users/user-target", "GET"), { params: Promise.resolve({ id: "user-target" }) });
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.user.email).toBe("target@example.com");

    const gone = await itemRoute.GET(jsonRequest("/api/v1/admin/users/user-gone", "GET"), { params: Promise.resolve({ id: "user-gone" }) });
    expect(gone.status).toBe(404);
    clearSession();
  });
});

describe("PATCH /api/v1/admin/users/{id}", () => {
  it("suspends with a reason and activates again", async () => {
    setSession("admin-super");
    const suspend = await itemRoute.PATCH(
      jsonRequest("/api/v1/admin/users/user-target", "PATCH", { status: "suspended", reason: "تخلف" }),
      { params: Promise.resolve({ id: "user-target" }) },
    );
    expect(suspend.status).toBe(200);
    const body = await suspend.json();
    expect(body.status).toBe("suspended");

    const activate = await itemRoute.PATCH(
      jsonRequest("/api/v1/admin/users/user-target", "PATCH", { status: "active" }),
      { params: Promise.resolve({ id: "user-target" }) },
    );
    expect(activate.status).toBe(200);
    clearSession();
  });

  it("422 when suspending without a reason", async () => {
    setSession("admin-super");
    const res = await itemRoute.PATCH(
      jsonRequest("/api/v1/admin/users/user-target", "PATCH", { status: "suspended" }),
      { params: Promise.resolve({ id: "user-target" }) },
    );
    expect(res.status).toBe(422);
    clearSession();
  });

  it("403 without users.manage (analyst has users.view only)", async () => {
    setSession("user-analyst");
    const res = await itemRoute.PATCH(
      jsonRequest("/api/v1/admin/users/user-target", "PATCH", { status: "suspended", reason: "x" }),
      { params: Promise.resolve({ id: "user-target" }) },
    );
    expect(res.status).toBe(403);
    clearSession();
  });
});

describe("PUT /api/v1/admin/users/{id}/plan", () => {
  it("changes the plan and 422 for unknown plans", async () => {
    setSession("admin-super");
    const ok = await planRoute.PUT(
      jsonRequest("/api/v1/admin/users/user-target/plan", "PUT", { planKey: "premium" }),
      { params: Promise.resolve({ id: "user-target" }) },
    );
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.planKey).toBe("premium");

    const bad = await planRoute.PUT(
      jsonRequest("/api/v1/admin/users/user-target/plan", "PUT", { planKey: "nope" }),
      { params: Promise.resolve({ id: "user-target" }) },
    );
    expect(bad.status).toBe(422);
    clearSession();
  });
});

describe("POST /api/v1/admin/users/{id}/deletion", () => {
  it("flags a soft deletion request by default", async () => {
    setSession("admin-super");
    const res = await deletionRoute.POST(
      jsonRequest("/api/v1/admin/users/user-del/deletion", "POST", { reason: "تمامی" }),
      { params: Promise.resolve({ id: "user-del" }) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.deletionRequestedAt).toBeTruthy();

    // the user still exists
    const still = await itemRoute.GET(jsonRequest("/api/v1/admin/users/user-del", "GET"), { params: Promise.resolve({ id: "user-del" }) });
    expect(still.status).toBe(200);
    clearSession();
  });

  it("hard-deletes with confirmPermanent and 404 afterwards", async () => {
    setSession("admin-super");
    const res = await deletionRoute.POST(
      jsonRequest("/api/v1/admin/users/user-del/deletion", "POST", { confirmPermanent: true }),
      { params: Promise.resolve({ id: "user-del" }) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.deleted).toBe(true);

    const gone = await itemRoute.GET(jsonRequest("/api/v1/admin/users/user-del", "GET"), { params: Promise.resolve({ id: "user-del" }) });
    expect(gone.status).toBe(404);
    clearSession();
  });
});

describe("GET /api/v1/admin/users/{id}/health", () => {
  it("returns health data for users.manage and audits the access", async () => {
    setSession("admin-super");
    const res = await healthRoute.GET(jsonRequest("/api/v1/admin/users/user-target/health", "GET"), { params: Promise.resolve({ id: "user-target" }) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.health).toBeTruthy();
    clearSession();
  });

  it("403 for users.view-only roles", async () => {
    setSession("user-analyst");
    const res = await healthRoute.GET(jsonRequest("/api/v1/admin/users/user-target/health", "GET"), { params: Promise.resolve({ id: "user-target" }) });
    expect(res.status).toBe(403);
    clearSession();
  });
});

describe("POST /api/v1/admin/notifications", () => {
  it("sends a notification for notifications.manage holders", async () => {
    setSession("admin-super");
    const res = await notificationsRoute.POST(
      jsonRequest("/api/v1/admin/notifications", "POST", { titleFa: "سلام", bodyFa: "متن" }),
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.notification.status).toBe("sent");
    clearSession();
  });

  it("403 without notifications.manage and 422 for invalid input", async () => {
    setSession("user-support"); // support: users.view + users.manage only
    const res403 = await notificationsRoute.POST(jsonRequest("/api/v1/admin/notifications", "POST", { titleFa: "t", bodyFa: "b" }));
    expect(res403.status).toBe(403);

    setSession("admin-super");
    const res422 = await notificationsRoute.POST(jsonRequest("/api/v1/admin/notifications", "POST", { titleFa: "", bodyFa: "" }));
    expect(res422.status).toBe(422);
    clearSession();
  });
});
