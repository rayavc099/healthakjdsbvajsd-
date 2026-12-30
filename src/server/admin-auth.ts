/**
 * P4-T01 — minimal admin role check, server only.
 *
 * The full RBAC (9 roles, permission mapping, admin UI) lands in P6-T01.
 * This helper is the single place that answers "does this user hold this
 * admin role?" — the AI Gateway's kill switch / config endpoints use it
 * today, and the P6 admin panel will reuse it.
 */
import { and, eq } from "drizzle-orm";
import { getDb } from "@/data/db";
import { adminRoles, userAdminRoles } from "@/data/schema";

/** The admin role key if the user holds it, otherwise null. */
export async function getAdminRoleKey(
  userId: string,
  requiredRoleKey: string,
): Promise<string | null> {
  const db = getDb();
  const [row] = await db
    .select({ roleKey: adminRoles.key })
    .from(userAdminRoles)
    .innerJoin(adminRoles, eq(adminRoles.id, userAdminRoles.roleId))
    .where(and(eq(userAdminRoles.userId, userId), eq(adminRoles.key, requiredRoleKey)))
    .limit(1);
  return row?.roleKey ?? null;
}

/** True when the user holds the given admin role. */
export async function isAdmin(userId: string, requiredRoleKey = "super_admin"): Promise<boolean> {
  return (await getAdminRoleKey(userId, requiredRoleKey)) !== null;
}
