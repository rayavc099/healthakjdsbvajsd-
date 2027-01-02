/**
 * P6-T01 — the admin routes (real SQLite, real handlers, real RBAC).
 * Sessions are real signed tokens; only the cookie jar is mocked.
 * Covers: login (success + wrong password + non-admin), /me (200/401/403),
 * /dashboard (200 + permission-gated 403), /audit-logs (200 + gating).
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "@/data/schema";
import { createSessionToken, hashPassword, SESSION_COOKIE } from "@/server/auth";
import { PERMISSIONS, ROLES, ROLE_PERMISSIONS } from "@/data/seed-data";

const dbPath = path.join(os.tmpdir(), `health-p6t01-routes-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

const PASSWORD = "correct-horse-battery";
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

type AdminLoginRoute = typeof import("@/app/api/v1/admin/login/route");
type AdminMeRoute = typeof import("@/app/api/v1/admin/me/route");
type AdminDashboardRoute = typeof import("@/app/api/v1/admin/dashboard/route");
type AdminAuditRoute = typeof import("@/app/api/v1/admin/audit-logs/route");
let loginRoute: AdminLoginRoute;
let meRoute: AdminMeRoute;
let dashboardRoute: AdminDashboardRoute;
let auditRoute: AdminAuditRoute;

async function seedRbac(db: ReturnType<typeof drizzle<typeof schema>>) {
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
}

beforeAll(async () => {
  delete (globalThis as unknown as { __db?: unknown }).__db;
  const sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  await seedRbac(db);

  const passwordHash = await hashPassword(PASSWORD);
  // super_admin (all permissions)
  await db.insert(schema.users).values({ id: "admin-super", email: "super@example.com", passwordHash, timezone: "Asia/Tehran", locale: "fa" });
  await db.insert(schema.userAdminRoles).values({ userId: "admin-super", roleId: "role_super_admin" });
  // plain user (no admin role)
  await db.insert(schema.users).values({ id: "plain-user", email: "plain@example.com", passwordHash, timezone: "Asia/Tehran", locale: "fa" });
  // analyst — has analytics.view but NOT security.audit.view
  await db.insert(schema.users).values({ id: "user-analyst", email: "analyst@example.com", passwordHash, timezone: "Asia/Tehran", locale: "fa" });
  await db.insert(schema.userAdminRoles).values({ userId: "user-analyst", roleId: "role_analyst" });
  // support — admin role, but NO analytics.view
  await db.insert(schema.users).values({ id: "user-support", email: "support@example.com", passwordHash, timezone: "Asia/Tehran", locale: "fa" });
  await db.insert(schema.userAdminRoles).values({ userId: "user-support", roleId: "role_support" });

  loginRoute = await import("@/app/api/v1/admin/login/route");
  meRoute = await import("@/app/api/v1/admin/me/route");
  dashboardRoute = await import("@/app/api/v1/admin/dashboard/route");
  auditRoute = await import("@/app/api/v1/admin/audit-logs/route");
});

function setSession(userId: string) {
  cookieJar.set(SESSION_COOKIE, createSessionToken(userId));
}

function clearSession() {
  cookieJar.delete(SESSION_COOKIE);
}

describe("POST /api/v1/admin/login", () => {
  it("signs in an admin and returns roles + permissions", async () => {
    clearSession();
    const res = await loginRoute.POST(
      new Request("http://localhost/api/v1/admin/login", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.42" },
        body: JSON.stringify({ email: "super@example.com", password: PASSWORD }),
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.admin.roles[0].key).toBe("super_admin");
    expect(body.admin.permissions.length).toBe(PERMISSIONS.length);
    expect(cookieJar.get(SESSION_COOKIE)).toBeTruthy();
  });

  it("rejects a wrong password with 401", async () => {
    const res = await loginRoute.POST(
      new Request("http://localhost/api/v1/admin/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "super@example.com", password: "wrong" }),
      }),
    );
    expect(res.status).toBe(401);
  });

  it("rejects a user without admin roles with 401", async () => {
    const res = await loginRoute.POST(
      new Request("http://localhost/api/v1/admin/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "plain@example.com", password: PASSWORD }),
      }),
    );
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.code).toBe("INVALID_CREDENTIALS");
  });

  it("validates input with 422", async () => {
    const res = await loginRoute.POST(
      new Request("http://localhost/api/v1/admin/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "not-an-email", password: "" }),
      }),
    );
    expect(res.status).toBe(422);
  });
});

describe("GET /api/v1/admin/me", () => {
  it("returns the admin context for a signed-in admin", async () => {
    setSession("admin-super");
    const res = await meRoute.GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.admin.roles.map((r: { key: string }) => r.key)).toContain("super_admin");
    expect(body.admin.permissions.length).toBe(PERMISSIONS.length);
    clearSession();
  });

  it("401 without a session", async () => {
    clearSession();
    const res = await meRoute.GET();
    expect(res.status).toBe(401);
  });

  it("403 for a session without admin roles", async () => {
    setSession("plain-user");
    const res = await meRoute.GET();
    expect(res.status).toBe(403);
    clearSession();
  });
});

describe("GET /api/v1/admin/dashboard", () => {
  it("returns the dashboard summary for analytics.view holders", async () => {
    setSession("user-analyst");
    const res = await dashboardRoute.GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.dashboard.users.total).toBe(4);
    expect(body.dashboard.activity.dau).toBe(0);
    expect(body.dashboard.ai.requests30d).toBe(0);
    expect(body.dashboard.generatedAt).toBeTruthy();
    clearSession();
  });

  it("403 for an admin without analytics.view", async () => {
    setSession("user-support");
    const res = await dashboardRoute.GET();
    expect(res.status).toBe(403);
    clearSession();
  });
});

describe("GET /api/v1/admin/audit-logs", () => {
  it("403 for an admin without security.audit.view", async () => {
    setSession("user-analyst");
    const res = await auditRoute.GET(new Request("http://localhost/api/v1/admin/audit-logs"));
    expect(res.status).toBe(403);
    clearSession();
  });

  it("returns logs for security.audit.view holders", async () => {
    // super_admin performs a login first so at least one audit entry exists
    clearSession();
    await loginRoute.POST(
      new Request("http://localhost/api/v1/admin/login", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.7" },
        body: JSON.stringify({ email: "super@example.com", password: PASSWORD }),
      }),
    );
    setSession("admin-super");
    const res = await auditRoute.GET(new Request("http://localhost/api/v1/admin/audit-logs"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.count).toBeGreaterThanOrEqual(1);
    const loginEntry = body.logs.find((l: { action: string }) => l.action === "admin.login");
    expect(loginEntry).toBeTruthy();
    // super_admin can see the IP hash detail
    expect(loginEntry.ipHash).toMatch(/^[a-f0-9]{64}$/);
    clearSession();
  });
});
