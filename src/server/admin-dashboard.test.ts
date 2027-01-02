/**
 * P6-T01 — dashboard summary service: user counts, DAU/MAU from
 * lastActiveAt, AI usage/cost aggregation, and error counts.
 */
import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "@/data/schema";
import { buildAdminDashboard } from "@/server/admin-dashboard";

const dbPath = path.join(os.tmpdir(), `health-p6t01-dash-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

const NOW = new Date("2026-12-27T12:00:00Z"); // fixed clock for deterministic DAU/MAU

let db: ReturnType<typeof drizzle<typeof schema>>;

beforeAll(async () => {
  delete (globalThis as unknown as { __db?: unknown }).__db;
  const sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });

  const day = 24 * 60 * 60 * 1000;
  const rows = [
    { id: "u1", email: "u1@example.com", createdAt: NOW, lastActiveAt: NOW, status: "active" },
    { id: "u2", email: "u2@example.com", createdAt: NOW, lastActiveAt: new Date(NOW.getTime() - 2 * day), status: "active" },
    { id: "u3", email: "u3@example.com", createdAt: NOW, lastActiveAt: new Date(NOW.getTime() - 40 * day), status: "active" },
    { id: "u4", email: "u4@example.com", createdAt: NOW, lastActiveAt: null, status: "suspended" },
    { id: "u5", email: "u5@example.com", createdAt: NOW, lastActiveAt: null, status: "active" },
    { id: "u6", email: "u6@example.com", createdAt: new Date(NOW.getTime() - 5 * day), lastActiveAt: null, status: "active", deletedAt: new Date(NOW.getTime() - 1 * day) },
  ];
  await db.insert(schema.users).values(rows);

  await db.insert(schema.aiUsageLogs).values([
    { id: "l1", userId: "u1", feature: "chat", provider: "openai", costMicroUsd: 120_000, status: "ok", model: "gpt-x", createdAt: new Date(NOW.getTime() - 2 * 3600 * 1000) },
    { id: "l2", userId: "u2", feature: "food.analyze", provider: "openai", costMicroUsd: 80_000, status: "ok", model: "gpt-x", createdAt: new Date(NOW.getTime() - 5 * 3600 * 1000) },
    { id: "l3", userId: "u1", feature: "chat", provider: "anthropic", costMicroUsd: 50_000, status: "error", errorCode: "RATE_LIMIT", model: "claude-x", createdAt: new Date(NOW.getTime() - 3 * 3600 * 1000) },
    { id: "l4", userId: "u3", feature: "chat", provider: "openai", costMicroUsd: 20_000, status: "error", errorCode: "TIMEOUT", model: "gpt-x", createdAt: new Date(NOW.getTime() - 10 * 3600 * 1000) },
    // an old log beyond the 30-day window — must be excluded
    { id: "l5", userId: "u1", feature: "chat", provider: "openai", costMicroUsd: 99_000, status: "ok", model: "gpt-x", createdAt: new Date(NOW.getTime() - 40 * day) },
  ]);
});

describe("admin-dashboard", () => {
  it("counts users, active and suspended, excluding deleted", async () => {
    const dash = await buildAdminDashboard("Asia/Tehran", NOW);
    expect(dash.users.total).toBe(5); // u6 deleted
    expect(dash.users.active).toBe(4);
    expect(dash.users.suspended).toBe(1);
    expect(dash.users.newToday).toBe(5); // all non-deleted created today
  });

  it("computes DAU/MAU from lastActiveAt", async () => {
    const dash = await buildAdminDashboard("Asia/Tehran", NOW);
    expect(dash.activity.dau).toBe(1); // u1 active today
    expect(dash.activity.mau).toBe(2); // u1, u2 within 30 days; u3 at 40d excluded
  });

  it("aggregates AI usage and cost over 30 days", async () => {
    const dash = await buildAdminDashboard("Asia/Tehran", NOW);
    expect(dash.ai.requests30d).toBe(4); // l5 excluded
    expect(dash.ai.requestsByFeature.find((f) => f.feature === "chat")).toEqual({ feature: "chat", count: 3 });
    expect(dash.ai.costMicroUsd30d).toBe(270_000); // 120+80+50+20 thousand
    expect(dash.ai.costByProvider.find((p) => p.provider === "openai")).toEqual({ provider: "openai", costMicroUsd: 220_000 });
    expect(dash.ai.costByProvider.find((p) => p.provider === "anthropic")).toEqual({ provider: "anthropic", costMicroUsd: 50_000 });
  });

  it("counts AI errors over 24 hours by code", async () => {
    const dash = await buildAdminDashboard("Asia/Tehran", NOW);
    expect(dash.errors.aiErrors24h).toBe(2);
    const codes = dash.errors.aiErrorsByCode.map((c) => c.errorCode).sort();
    expect(codes).toEqual(["RATE_LIMIT", "TIMEOUT"]);
  });
});
