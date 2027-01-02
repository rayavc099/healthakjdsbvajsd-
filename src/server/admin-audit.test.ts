/**
 * P6-T01 — audit service: writes, ordering, filters, and gating of
 * before/after detail behind the security.audit.view permission.
 */
import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "@/data/schema";
import { hashIp, listAuditLogs, writeAudit } from "@/server/admin-audit";

const dbPath = path.join(os.tmpdir(), `health-p6t01-audit-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

let db: ReturnType<typeof drizzle<typeof schema>>;

beforeAll(async () => {
  delete (globalThis as unknown as { __db?: unknown }).__db;
  const sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  await db.insert(schema.users).values({ id: "auditor", timezone: "Asia/Tehran", locale: "fa" });
  await db.insert(schema.users).values({ id: "actor", timezone: "Asia/Tehran", locale: "fa" });
});

describe("admin-audit", () => {
  it("hashIp is a stable sha-256 hex digest", async () => {
    expect(hashIp("203.0.113.7")).toMatch(/^[a-f0-9]{64}$/);
    expect(hashIp("203.0.113.7")).toBe(hashIp("203.0.113.7"));
    expect(hashIp(null)).toBeNull();
  });

  it("writes and lists entries newest first, with filters", async () => {
    await writeAudit({
      actorUserId: "actor",
      action: "user.suspend",
      entityType: "user",
      entityId: "u-9",
      beforeJson: { status: "active" },
      afterJson: { status: "suspended" },
      clientIp: "203.0.113.9",
    });
    await new Promise((r) => setTimeout(r, 5));
    await writeAudit({ actorUserId: "actor", action: "user.login", entityType: "user", entityId: "u-9" });
    await new Promise((r) => setTimeout(r, 5));
    await writeAudit({ actorUserId: "auditor", action: "user.suspend", entityType: "user", entityId: "u-2" });

    const all = await listAuditLogs(["security.audit.view", "users.view"]);
    expect(all.length).toBe(3);
    // newest first: the third write (suspend by auditor on u-2)
    expect(all[0].action).toBe("user.suspend");
    expect(all[0].actorUserId).toBe("auditor");
    expect(all[0].entityId).toBe("u-2");
    const suspendWithIp = all.find((e) => e.entityId === "u-9" && e.action === "user.suspend")!;
    expect(suspendWithIp.ipHash).toBe(hashIp("203.0.113.9"));
    expect(suspendWithIp.beforeJson).toEqual({ status: "active" });

    const byAction = await listAuditLogs(["security.audit.view"], { action: "user.login" });
    expect(byAction.length).toBe(1);
    expect(byAction[0].actorUserId).toBe("actor");

    const byActor = await listAuditLogs(["security.audit.view"], { actorUserId: "auditor" });
    expect(byActor.length).toBe(1);
    expect(byActor[0].entityId).toBe("u-2");

    const limited = await listAuditLogs(["security.audit.view"], { limit: 2 });
    expect(limited.length).toBe(2);
  });

  it("hides before/after detail and IP hash without security.audit.view", async () => {
    const masked = await listAuditLogs(["users.view"]);
    expect(masked.length).toBe(3);
    for (const entry of masked) {
      expect(entry.beforeJson).toBeNull();
      expect(entry.afterJson).toBeNull();
      expect(entry.ipHash).toBeNull();
      // the coarse facts remain visible
      expect(entry.action).toBeTruthy();
      expect(entry.actorUserId).toBeTruthy();
    }
  });

  it("writeAudit never throws for unknown actors and strips nothing", async () => {
    await writeAudit({ actorUserId: "unknown-actor", action: "ai.kill_switch", entityType: "kill_switch" });
    const logs = await listAuditLogs(["security.audit.view"], { action: "ai.kill_switch" });
    expect(logs.length).toBe(1);
    // unknown actors are kept, but the FK-constrained actor column is null
    expect(logs[0].actorUserId).toBeNull();
    expect(logs[0].entityType).toBe("kill_switch");
  });
});
