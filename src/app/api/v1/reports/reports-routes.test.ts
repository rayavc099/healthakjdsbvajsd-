/**
 * P5-T02 — the /api/v1/reports HTTP route (real SQLite, real handler).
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

const dbPath = path.join(os.tmpdir(), `health-p5t02-routes-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

const USER = "user_p5t02_routes";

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

type ReportsRoute = typeof import("@/app/api/v1/reports/route");
let route: ReportsRoute;
let sqlite: Database.Database;

beforeAll(async () => {
  delete (globalThis as unknown as { __db?: unknown }).__db;
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  migrate(drizzle(sqlite, { schema }), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  const db = drizzle(sqlite, { schema });
  await db.insert(schema.users).values([{ id: USER, timezone: "Asia/Tehran", locale: "fa" }]);
  await db.insert(schema.userProfiles).values({
    id: "profile_p5t02_routes",
    userId: USER,
    sexForFormula: "male",
    birthDate: "1995-04-12",
    heightCm: 175,
    currentWeightKg: 75,
    activityLevel: "light",
    consentHealthDataAt: new Date(),
  });
  await db.insert(schema.userGoals).values({
    id: "goal_p5t02_routes",
    userId: USER,
    goalType: "maintain",
    activityLevel: "light",
    sessionsPerWeek: 3,
    estimatedBmr: 1600,
    estimatedTdee: 2200,
    goalKcal: 2200,
    formulaVersion: "v1",
    effectiveFrom: new Date(),
  });

  route = await import("@/app/api/v1/reports/route");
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

describe("reports route (P5-T02)", () => {
  it("requires a session", async () => {
    const res = await route.GET(new Request("http://localhost/api/v1/reports"));
    expect(res.status).toBe(401);
  });

  it("returns the weekly report by default and validates period/date", async () => {
    cookieJar.set(SESSION_COOKIE, createSessionToken(USER));

    const res = await route.GET(new Request("http://localhost/api/v1/reports"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.report.period).toBe("weekly");
    expect(body.report).toHaveProperty("weekStart");
    expect(body.report).toHaveProperty("smartCoach");
    expect(body.report.smartCoach.sectionsFa.length).toBeGreaterThan(0);

    const daily = await route.GET(
      new Request("http://localhost/api/v1/reports?period=daily&date=2026-12-27"),
    );
    expect(daily.status).toBe(200);
    const dailyBody = await daily.json();
    expect(dailyBody.report.period).toBe("daily");
    expect(dailyBody.report.date).toBe("2026-12-27");

    const monthly = await route.GET(
      new Request("http://localhost/api/v1/reports?period=monthly&date=2026-12-27"),
    );
    expect(monthly.status).toBe(200);
    const monthlyBody = await monthly.json();
    expect(monthlyBody.report.period).toBe("monthly");
    expect(monthlyBody.report.monthStart).toBe("2026-12-01");

    const badPeriod = await route.GET(
      new Request("http://localhost/api/v1/reports?period=yearly"),
    );
    expect(badPeriod.status).toBe(422);

    const badDate = await route.GET(
      new Request("http://localhost/api/v1/reports?period=weekly&date=not-a-date"),
    );
    expect(badDate.status).toBe(422);
  });
});
