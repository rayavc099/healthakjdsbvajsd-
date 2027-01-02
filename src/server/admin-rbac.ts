/**
 * Admin RBAC (P6-T01, spec 13).
 *
 * Role-based access control: a user's admin capabilities come ONLY from
 * the roles assigned to them (user_admin_roles), and each role's
 * permissions come from the seeded role→permission mapping
 * (admin_role_permissions). Nothing is hardcoded per user — the DB is the
 * single source of truth, and super_admin always has every permission.
 *
 * Permissions gate admin routes; the full matrix of who can do what is
 * visible via getUserPermissions so the panel can render menus correctly.
 */

import { and, eq } from "drizzle-orm";
import { getDb } from "@/data/db";
import {
  adminPermissions,
  adminRoles,
  adminRolePermissions,
  userAdminRoles,
  users,
} from "@/data/schema";

export interface AdminRoleView {
  key: string;
  nameFa: string;
  description: string | null;
}

export interface AdminContext {
  userId: string;
  displayName: string | null;
  email: string | null;
  roles: AdminRoleView[];
  permissions: string[];
}

/** All roles the user holds, with their seeded definitions. */
export async function getUserRoles(userId: string): Promise<AdminRoleView[]> {
  const db = getDb();
  const rows = await db
    .select({
      key: adminRoles.key,
      nameFa: adminRoles.nameFa,
      description: adminRoles.description,
    })
    .from(userAdminRoles)
    .innerJoin(adminRoles, eq(adminRoles.id, userAdminRoles.roleId))
    .where(eq(userAdminRoles.userId, userId))
    .orderBy(adminRoles.key);
  return rows.map((r) => ({
    key: r.key,
    nameFa: r.nameFa,
    description: r.description,
  }));
}

/** The union of permissions granted by all the user's roles. */
export async function getUserPermissions(userId: string): Promise<string[]> {
  const db = getDb();
  const rows = await db
    .select({ key: adminPermissions.key })
    .from(userAdminRoles)
    .innerJoin(adminRolePermissions, eq(adminRolePermissions.roleId, userAdminRoles.roleId))
    .innerJoin(adminPermissions, eq(adminPermissions.id, adminRolePermissions.permissionId))
    .where(eq(userAdminRoles.userId, userId));
  return [...new Set(rows.map((r) => r.key))].sort();
}

/** True when the user holds at least one admin role. */
export async function isAdminUser(userId: string): Promise<boolean> {
  const db = getDb();
  const [row] = await db
    .select({ userId: userAdminRoles.userId })
    .from(userAdminRoles)
    .where(eq(userAdminRoles.userId, userId))
    .limit(1);
  return row !== undefined;
}

/** True when one of the user's roles grants the permission. */
export async function hasPermission(userId: string, permissionKey: string): Promise<boolean> {
  const db = getDb();
  const [row] = await db
    .select({ key: adminPermissions.key })
    .from(userAdminRoles)
    .innerJoin(adminRolePermissions, eq(adminRolePermissions.roleId, userAdminRoles.roleId))
    .innerJoin(adminPermissions, eq(adminPermissions.id, adminRolePermissions.permissionId))
    .where(
      and(
        eq(userAdminRoles.userId, userId),
        eq(adminPermissions.key, permissionKey),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/**
 * Full admin context for the current user, or null when the user is not an
 * admin at all. This is the entry point for every admin route.
 */
export async function getAdminContext(userId: string): Promise<AdminContext | null> {
  const db = getDb();
  const [user] = await db
    .select({ id: users.id, displayName: users.displayName, email: users.email })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) return null;

  const roles = await getUserRoles(userId);
  if (roles.length === 0) return null;

  const permissions = await getUserPermissions(userId);
  return {
    userId: user.id,
    displayName: user.displayName,
    email: user.email,
    roles,
    permissions,
  };
}
