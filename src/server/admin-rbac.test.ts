/**
 * P6-T01 — Admin RBAC service against a real migrated SQLite DB.
 * The role→permission matrix is seeded from the same constants as
 * `npm run db:seed`, so the tests cover the real production path.
 */
import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "@/data/schema";
import {
  getAdminContext,
  getUserPermissions,
  getUserRoles,
  hasPermission,
  isAdminUser,
} from "@/server/admin-rbac";
import { PERMISSIONS, ROLES, ROLE_PERMISSIONS } from "@/data/seed-data";

const dbPath = path.join(os.tmpdir(), `health-p6t01-rbac-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

async function seedRbac(db: ReturnType<typeof drizzle<typeof schema>>) {
  await db.insert(schema.adminRoles).values(ROLES.map((r) => ({ id: r.id, key: r.key, nameFa: r.nameFa, description: r.description, isSystem: r.isSystem })));
  await db.insert(schema.adminPermissions).values(PERMISSIONS.map((p) => ({ id: p.id, key: p.key, description: p.description })));
  const entries: Array<{ roleId: string; permissionId: string }> = [];
  for (const role of ROLES) {
    for (const permKey of ROLE_PERMISSIONS[role.key] ?? []) {
      const perm = PERMISSIONS.find((p) => p.key === permKey)!;
      entries.push({ roleId: role.id, permissionId: perm.id });
    }
  }
  await db.insert(schema.adminRolePermissions).values(entries);
}

async function addUser(db: ReturnType<typeof drizzle<typeof schema>>, id: string): Promise<string> {
  await db.insert(schema.users).values({ id, timezone: "Asia/Tehran", locale: "fa" });
  return id;
}

let db: ReturnType<typeof drizzle<typeof schema>>;

beforeAll(async () => {
  delete (globalThis as unknown as { __db?: unknown }).__db;
  const sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  await seedRbac(db);
});

describe("admin-rbac", () => {
  it("returns no roles/permissions for a user without admin roles", async () => {
    const uid = await addUser(db, "u-rbac-1");
    expect(await getUserRoles(uid)).toEqual([]);
    expect(await getUserPermissions(uid)).toEqual([]);
    expect(await isAdminUser(uid)).toBe(false);
    expect(await getAdminContext(uid)).toBeNull();
  });

  it("unions permissions across roles without duplicates", async () => {
    const uid = await addUser(db, "u-rbac-2");
    await db.insert(schema.userAdminRoles).values([
      { userId: uid, roleId: "role_admin" },
      { userId: uid, roleId: "role_nutrition_editor" },
    ]);

    const roles = await getUserRoles(uid);
    expect(roles.map((r) => r.key).sort()).toEqual(["admin", "nutrition_editor"]);

    const perms = await getUserPermissions(uid);
    expect(perms).toContain("users.manage");
    expect(perms).toContain("foods.verify");
    expect(perms).not.toContain("security.audit.view");
    expect(new Set(perms).size).toBe(perms.length);
    // admin has 13 permissions; nutrition_editor's 5 are a subset.
    expect(perms.length).toBe(13);

    const ctx = await getAdminContext(uid);
    expect(ctx).not.toBeNull();
    expect(ctx?.userId).toBe(uid);
    expect(ctx?.roles.length).toBe(2);
    expect(ctx?.permissions.length).toBe(perms.length);
  });

  it("super_admin always carries every permission", async () => {
    const uid = await addUser(db, "u-rbac-3");
    await db.insert(schema.userAdminRoles).values({ userId: uid, roleId: "role_super_admin" });

    const ctx = await getAdminContext(uid);
    expect(ctx).not.toBeNull();
    expect(ctx?.roles[0].key).toBe("super_admin");
    for (const p of PERMISSIONS) {
      expect(ctx?.permissions).toContain(p.key);
    }
  });

  it("hasPermission respects the union of roles", async () => {
    const uid = await addUser(db, "u-rbac-4");
    await db.insert(schema.userAdminRoles).values({ userId: uid, roleId: "role_support" });
    expect(await hasPermission(uid, "users.view")).toBe(true);
    expect(await hasPermission(uid, "users.manage")).toBe(true);
    expect(await hasPermission(uid, "finance.view")).toBe(false);
    expect(await hasPermission("no-such-user", "users.view")).toBe(false);
  });

  it("isAdminUser is true only with an admin role", async () => {
    const uid = await addUser(db, "u-rbac-5");
    expect(await isAdminUser(uid)).toBe(false);
    await db.insert(schema.userAdminRoles).values({ userId: uid, roleId: "role_analyst" });
    expect(await isAdminUser(uid)).toBe(true);
  });
});
