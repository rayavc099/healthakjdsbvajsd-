/**
 * P5-T05 — the /api/v1/health/energy route (real SQLite, real handler).
 * Sessions are real signed tokens; only the cookie jar is mocked.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "@/data/schema";
import { createSessionToken, SESSION_COOKIE } from "@/server/auth";

const dbPath = path.join(os.tmpdir(), `health-p5t05-routes-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

const USER = "user_p5t05_routes";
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

type EnergyRoute = typeof import("@/app/api/v1/health/energy/route");
let route: EnergyRoute;
let sqlite: Database.Database;

beforeAll(async () => {
  delete (globalThis as unknown as { __db?: unknown }).__db;
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  migrate(drizzle(sqlite, { schema }), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  const db = drizzle(sqlite, { schema });
  await db.insert(schema.users).values([{ id: USER, timezone: "Asia/Tehran", locale: "fa" }]);
  await db.insert(schema.userProfiles).values({
    id: "profile_p5t05_routes",
    userId: USER,
    sexForFormula: "female",
    birthDate: "1992-06-15",
    heightCm: 168,
    currentWeightKg: 65,
    activityLevel: "light",
    consentHealthDataAt: new Date(),
  });
  await db.insert(schema.userGoals).values({
    id: "goal_p5t05_routes",
    userId: USER,
    goalType: "maintain",
    activityLevel: "light",
    sessionsPerWeek: 3,
    estimatedBmr: 1450,
    estimatedTdee: 2000,
    goalKcal: 2000,
    formulaVersion: "v1",
    effectiveFrom: new Date(),
  });
  route = await import("@/app/api/v1/health/energy/route");
});

afterAll(() => {
  sqlite.close();
  for (const suffix of ["", "-wal", "-shm"]) {
    try {
      fs.rmSync(dbPath + suffix);
    } catch {
      /* ignore */
    }
  }
});

describe("adaptive energy route (P5-T05)", () => {
  it("requires a session", async () => {
    const res = await route.GET(new Request("http://localhost/api/v1/health/energy"));
    expect(res.status).toBe(401);
  });

  it("returns insufficient data when nothing is logged", async () => {
    cookieJar.set(SESSION_COOKIE, createSessionToken(USER));
    const res = await route.GET(new Request("http://localhost/api/v1/health/energy"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    const energy = body.energy;
    expect(energy.available).toBe(false);
    expect(energy.method).toBe("insufficient-data");
    expect(energy.tdeeKcal).toBeNull();
    expect(energy.bmrKcal).toBeGreaterThan(0);
    expect(energy.formulaTdeeKcal).toBeGreaterThan(0);
    expect(energy.confidence).toBe("low");
    expect(energy.windowDays).toBeGreaterThanOrEqual(28);
    expect(energy.noteFa).toContain("داده");
  });

  it("calibrates once multi-week data is logged", async () => {
    cookieJar.set(SESSION_COOKIE, createSessionToken(USER));
    const db = drizzle(sqlite, { schema });

    // 20 days of 1800 kcal/day.
    for (let i = 20, seq = 1; i >= 1; i--, seq++) {
      const d = new Date(Date.now() - i * 86_400_000);
      await db.insert(schema.mealLogs).values({
        id: `m_${seq}`,
        userId: USER,
        mealType: "lunch",
        loggedAt: d,
        source: "manual",
      });
      await db.insert(schema.mealLogItems).values({
        id: `mi_${seq}`,
        mealLogId: `m_${seq}`,
        quantity: 100,
        unit: "g",
        amountGrams: 100,
        kcalSnapshot: 1800,
        proteinGSnapshot: 10,
        carbsGSnapshot: 50,
        fatGSnapshot: 5,
        fiberGSnapshot: 2,
      });
    }

    const res = await route.GET(new Request("http://localhost/api/v1/health/energy"));
    expect(res.status).toBe(200);
    const body = await res.json();
    const energy = body.energy;
    expect(energy.available).toBe(true);
    expect(energy.method).toBe("calibrated");
    expect(energy.tdeeKcal).not.toBeNull();
    expect(energy.avgIntakeKcalPerDay).toBe(1800);
    expect(energy.loggedDays).toBe(20);
    expect(energy.confidence).toBe("medium");
    expect(energy.tdeeKcal!).toBeGreaterThan(0);
  });
});
