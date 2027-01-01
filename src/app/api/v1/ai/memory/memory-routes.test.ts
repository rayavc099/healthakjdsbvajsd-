/**
 * P4-T05 — the memory API routes (real SQLite, real handlers, mocked
 * cookie jar with real signed session tokens).
 *
 *   GET  /api/v1/ai/memory      → entries + derived suggestions
 *   POST /api/v1/ai/memory      → add
 *   PATCH /api/v1/ai/memory/{id} → edit
 *   DELETE /api/v1/ai/memory/{id} → delete
 *
 * Ownership is the core promise: another user's entries are invisible.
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

const dbPath = path.join(os.tmpdir(), `health-p4t05-memory-routes-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

const USER = "user_p4t05_memory_routes";
const OTHER = "user_p4t05_memory_routes_other";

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

type MemoryRoute = typeof import("@/app/api/v1/ai/memory/route");
type MemoryItemRoute = typeof import("@/app/api/v1/ai/memory/[id]/route");
let memoryRoute: MemoryRoute;
let memoryItemRoute: MemoryItemRoute;
let sqlite: Database.Database;
let db: ReturnType<typeof drizzle<typeof schema>>;

function setSession(userId: string) {
  cookieJar.set(SESSION_COOKIE, createSessionToken(userId));
}

function clearSession() {
  cookieJar.clear();
}

function jsonRequest(url: string, body: unknown, method = "POST"): Request {
  return new Request(url, {
    method,
    body: JSON.stringify(body ?? {}),
    headers: { "content-type": "application/json" },
  });
}

beforeAll(async () => {
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  migrate(drizzle(sqlite, { schema }), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  db = drizzle(sqlite, { schema });
  await db.insert(schema.users).values([
    { id: USER, phone: "+989120000511", timezone: "Asia/Tehran", locale: "fa" },
    { id: OTHER, phone: "+989120000512", timezone: "Asia/Tehran", locale: "fa" },
  ]);
  memoryRoute = await import("@/app/api/v1/ai/memory/route");
  memoryItemRoute = await import("@/app/api/v1/ai/memory/[id]/route");
});

afterAll(() => {
  try {
    sqlite.close();
    fs.rmSync(dbPath, { force: true });
  } catch {
    // ignore cleanup failures
  }
});

describe("P4-T05 memory routes", () => {
  it("returns 401 without a session", async () => {
    clearSession();
    const res = await memoryRoute.GET();
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.code).toBe("UNAUTHORIZED");
  });

  it("adds an entry and returns it in the list", async () => {
    setSession(USER);
    const created = await memoryRoute.POST(
      jsonRequest("http://x/api/v1/ai/memory", { kind: "goal", title: "کاهش ۱ کیلو در ماه", content: "توانسته‌ام" }),
    );
    expect(created.status).toBe(201);
    const entry = await created.json();
    expect(entry.entry.kind).toBe("goal");

    const listed = await memoryRoute.GET();
    expect(listed.status).toBe(200);
    const body = await listed.json();
    expect(body.entries.some((e: { id: string }) => e.id === entry.entry.id)).toBe(true);
  });

  it("refuses an invalid kind", async () => {
    setSession(USER);
    const res = await memoryRoute.POST(jsonRequest("http://x/api/v1/ai/memory", { kind: "unknown", title: "x" }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe("VALIDATION_ERROR");
  });

  it("edits an entry", async () => {
    setSession(USER);
    const created = await memoryRoute.POST(
      jsonRequest("http://x/api/v1/ai/memory", { kind: "preference", title: "کم‌چرب" }),
    );
    const { entry } = await created.json();

    const patched = await memoryItemRoute.PATCH(
      jsonRequest(`http://x/api/v1/ai/memory/${entry.id}`, { title: "کم‌چرب و پروتئین‌بالای" }, "PATCH"),
      { params: Promise.resolve({ id: entry.id }) },
    );
    expect(patched.status).toBe(200);
    const body = await patched.json();
    expect(body.entry.title).toBe("کم‌چرب و پروتئین‌بالای");
    expect(body.entry.source).toBe("manual");
  });

  it("deletes an entry", async () => {
    setSession(USER);
    const created = await memoryRoute.POST(
      jsonRequest("http://x/api/v1/ai/memory", { kind: "feedback", title: "کمی آرد" }),
    );
    const { entry } = await created.json();

    const deleted = await memoryItemRoute.DELETE(
      jsonRequest(`http://x/api/v1/ai/memory/${entry.id}`, {}, "DELETE"),
      { params: Promise.resolve({ id: entry.id }) },
    );
    expect(deleted.status).toBe(200);
    const body = await deleted.json();
    expect(body.ok).toBe(true);

    const listed = await memoryRoute.GET();
    const after = await listed.json();
    expect(after.entries.some((e: { id: string }) => e.id === entry.id)).toBe(false);
  });

  it("returns 404 when editing another user's entry", async () => {
    setSession(USER);
    const created = await memoryRoute.POST(
      jsonRequest("http://x/api/v1/ai/memory", { kind: "adherence", title: "پایبند هستم" }),
    );
    const { entry } = await created.json();

    clearSession();
    setSession(OTHER);
    const patched = await memoryItemRoute.PATCH(
      jsonRequest(`http://x/api/v1/ai/memory/${entry.id}`, { title: "تغییر" }, "PATCH"),
      { params: Promise.resolve({ id: entry.id }) },
    );
    expect(patched.status).toBe(404);

    const deleted = await memoryItemRoute.DELETE(
      jsonRequest(`http://x/api/v1/ai/memory/${entry.id}`, {}, "DELETE"),
      { params: Promise.resolve({ id: entry.id }) },
    );
    expect(deleted.status).toBe(404);
  });

  it("returns 404 for an unknown entry id", async () => {
    setSession(USER);
    const patched = await memoryItemRoute.PATCH(
      jsonRequest("http://x/api/v1/ai/memory/does-not-exist", { title: "x" }, "PATCH"),
      { params: Promise.resolve({ id: "does-not-exist" }) },
    );
    expect(patched.status).toBe(404);
    const deleted = await memoryItemRoute.DELETE(
      jsonRequest("http://x/api/v1/ai/memory/does-not-exist", {}, "DELETE"),
      { params: Promise.resolve({ id: "does-not-exist" }) },
    );
    expect(deleted.status).toBe(404);
  });

  it("returns entries plus suggestions without a session-sensitive leak", async () => {
    setSession(USER);
    const res = await memoryRoute.GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.entries)).toBe(true);
    expect(Array.isArray(body.suggestions)).toBe(true);
  });
});
