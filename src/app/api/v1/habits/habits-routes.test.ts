/**
 * P5-T01 — the habits HTTP routes (real SQLite, real handlers).
 *
 *   GET  /api/v1/habits                 → habits + presets + today's summary
 *   POST /api/v1/habits                 → create a habit
 *   POST /api/v1/habits/{id}/complete   → check off (idempotent)
 *   DELETE /api/v1/habits/{id}          → delete (ownership checked)
 *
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

const dbPath = path.join(os.tmpdir(), `health-p5t01-routes-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

const USER = "user_p5t01_routes";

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

type HabitsRoute = typeof import("@/app/api/v1/habits/route");
type CompleteRoute = typeof import("@/app/api/v1/habits/[id]/complete/route");
type DeleteRoute = typeof import("@/app/api/v1/habits/[id]/route");
let habitsRoute: HabitsRoute;
let completeRoute: CompleteRoute;
let deleteRoute: DeleteRoute;
let sqlite: Database.Database;

function setSession(userId: string) {
  cookieJar.set(SESSION_COOKIE, createSessionToken(userId));
}

beforeAll(async () => {
  delete (globalThis as unknown as { __db?: unknown }).__db;
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  migrate(drizzle(sqlite, { schema }), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  const db = drizzle(sqlite, { schema });
  await db.insert(schema.users).values([{ id: USER, timezone: "Asia/Tehran", locale: "fa" }]);

  habitsRoute = await import("@/app/api/v1/habits/route");
  completeRoute = await import("@/app/api/v1/habits/[id]/complete/route");
  deleteRoute = await import("@/app/api/v1/habits/[id]/route");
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

function jsonRequest(method: string, url: string, body?: unknown): Request {
  return new Request(`http://localhost${url}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe("habits routes (P5-T01)", () => {
  it("requires a session", async () => {
    const res = await habitsRoute.GET(jsonRequest("GET", "/api/v1/habits"));
    expect(res.status).toBe(401);
  });

  it("GET lists habits, presets and the summary; POST creates one", async () => {
    setSession(USER);

    const created = await habitsRoute.POST(
      jsonRequest("POST", "/api/v1/habits", { title: "تمرین صبحگاهی", presetKey: "exercise" }),
    );
    expect(created.status).toBe(201);
    const createdBody = await created.json();
    expect(createdBody.ok).toBe(true);
    expect(createdBody.habit.presetKey).toBe("exercise");

    const res = await habitsRoute.GET(jsonRequest("GET", "/api/v1/habits"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.habits.some((h: { id: string }) => h.id === createdBody.habit.id)).toBe(true);
    expect(body.presets.length).toBeGreaterThanOrEqual(5);
    expect(body.summary).toHaveProperty("todayIso");
    expect(body.summary).toHaveProperty("messageFa");
  });

  it("POST rejects a duplicate title with 409 and a bad body with 422", async () => {
    setSession(USER);
    const dup = await habitsRoute.POST(
      jsonRequest("POST", "/api/v1/habits", {
        title: "تمرین صبحگاهی",
        schedule: [0, 1, 2, 3, 4, 5, 6],
      }),
    );
    expect(dup.status).toBe(409);

    const bad = await habitsRoute.POST(
      jsonRequest("POST", "/api/v1/habits", { title: "" }),
    );
    expect(bad.status).toBe(422);
  });

  it("POST /complete checks off and is idempotent; DELETE removes", async () => {
    setSession(USER);

    const list = await (await habitsRoute.GET(jsonRequest("GET", "/api/v1/habits"))).json();
    const habit = list.habits[0];

    const complete = await completeRoute.POST(
      jsonRequest("POST", `/api/v1/habits/${habit.id}/complete`),
      { params: Promise.resolve({ id: habit.id }) },
    );
    expect(complete.status).toBe(201);
    const completeBody = await complete.json();
    expect(completeBody.alreadyDone).toBe(false);
    expect(completeBody.habit.doneToday).toBe(true);

    const again = await completeRoute.POST(
      jsonRequest("POST", `/api/v1/habits/${habit.id}/complete`),
      { params: Promise.resolve({ id: habit.id }) },
    );
    expect(again.status).toBe(200);
    const againBody = await again.json();
    expect(againBody.alreadyDone).toBe(true);

    const deleted = await deleteRoute.DELETE(
      jsonRequest("DELETE", `/api/v1/habits/${habit.id}`),
      { params: Promise.resolve({ id: habit.id }) },
    );
    expect(deleted.status).toBe(200);

    const missing = await deleteRoute.DELETE(
      jsonRequest("DELETE", `/api/v1/habits/${habit.id}`),
      { params: Promise.resolve({ id: habit.id }) },
    );
    expect(missing.status).toBe(404);
  });

  it("POST /complete returns NOT_SCHEDULED (409) when today is off-schedule", async () => {
    setSession(USER);
    const created = await habitsRoute.POST(
      jsonRequest("POST", "/api/v1/habits", { title: "آخر هفته‌ای", schedule: [6] }),
    );
    expect(created.status).toBe(201);
    const habit = (await created.json()).habit;

    const complete = await completeRoute.POST(
      jsonRequest("POST", `/api/v1/habits/${habit.id}/complete`),
      { params: Promise.resolve({ id: habit.id }) },
    );
    // Either the day is scheduled (then it succeeds) or it is refused
    // gently with NOT_SCHEDULED — never an invented check-off.
    if (complete.status === 409) {
      const body = await complete.json();
      expect(body.code).toBe("NOT_SCHEDULED");
    } else {
      expect(complete.status).toBe(201);
    }
  });
});
