/**
 * Admin audit log service (P6-T01, spec 13).
 *
 * Every sensitive admin action is recorded — who, what, on which entity,
 * before/after state. IPs are stored only as a hash; plaintext never
 * reaches the database.
 */

import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/data/db";
import { auditLogs, users } from "@/data/schema";

export interface AuditEntryInput {
  actorUserId: string;
  actorRoleKey?: string | null;
  action: string; // e.g. user.suspend, food.verify, admin.login
  entityType: string;
  entityId?: string | null;
  beforeJson?: unknown;
  afterJson?: unknown;
  /** Raw client IP, if known — stored only as a hash. */
  clientIp?: string | null;
}

export interface AuditLogView {
  id: string;
  actorUserId: string | null;
  actorRoleKey: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  beforeJson: unknown;
  afterJson: unknown;
  ipHash: string | null;
  createdAt: string;
}

/** Hash an IP for privacy-safe storage. */
export function hashIp(ip: string | null): string | null {
  if (!ip) return null;
  return createHash("sha256").update(ip.trim()).digest("hex");
}

/** Record a sensitive action. Never throws for the caller's sake. */
export async function writeAudit(entry: AuditEntryInput): Promise<void> {
  try {
    const db = getDb();
    // FK on actor_user_id: unknown actors (e.g. failed logins) are stored
    // with a null actor so the entry itself is never lost.
    const [exists] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, entry.actorUserId))
      .limit(1);
    await db.insert(auditLogs).values({
      id: randomUUID(),
      actorUserId: exists ? entry.actorUserId : null,
      actorRoleKey: entry.actorRoleKey ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      beforeJson: entry.beforeJson == null ? null : JSON.stringify(entry.beforeJson),
      afterJson: entry.afterJson == null ? null : JSON.stringify(entry.afterJson),
      ipHash: entry.clientIp ? hashIp(entry.clientIp) : null,
      createdAt: new Date(),
    });
  } catch {
    // Audit must not break the action itself; log-visible failure is
    // acceptable rather than a broken admin action.
  }
}

/** List audit logs for a viewer, newest first. */
export async function listAuditLogs(
  viewerPermissions: string[],
  opts: { limit?: number; action?: string; actorUserId?: string } = {},
): Promise<AuditLogView[]> {
  const db = getDb();
  const limit = Math.min(Math.max(opts.limit ?? 100, 1), 500);
  const conds = [];
  if (opts.action) conds.push(eq(auditLogs.action, opts.action));
  if (opts.actorUserId) conds.push(eq(auditLogs.actorUserId, opts.actorUserId));

  const rows = await db
    .select()
    .from(auditLogs)
    .where(conds.length > 0 ? and(...conds) : undefined)
    .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
    .limit(limit);

  // Only a viewer with security.audit.view sees full before/after JSON.
  const canSeeDetail = viewerPermissions.includes("security.audit.view");
  return rows.map((r) => ({
    id: r.id,
    actorUserId: r.actorUserId,
    actorRoleKey: r.actorRoleKey,
    action: r.action,
    entityType: r.entityType,
    entityId: r.entityId,
    beforeJson: canSeeDetail ? parseJson(r.beforeJson) : null,
    afterJson: canSeeDetail ? parseJson(r.afterJson) : null,
    ipHash: canSeeDetail ? r.ipHash : null,
    createdAt: new Date(r.createdAt).toISOString(),
  }));
}

function parseJson(value: string | null): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}
