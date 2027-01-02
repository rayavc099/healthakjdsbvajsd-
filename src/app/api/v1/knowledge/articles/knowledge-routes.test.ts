/**
 * P5-T04 — the /api/v1/knowledge/articles HTTP routes (real SQLite, real handler).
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
import { seedKnowledgeArticles } from "@/data/knowledge-seed-runner";
import { KNOWLEDGE_SEED } from "@/data/knowledge-seed-data";

const dbPath = path.join(os.tmpdir(), `health-p5t04-routes-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

const USER = "user_p5t04_routes";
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

type ListRoute = typeof import("@/app/api/v1/knowledge/articles/route");
type SlugRoute = typeof import("@/app/api/v1/knowledge/articles/[slug]/route");

let listRoute: ListRoute;
let slugRoute: SlugRoute;
let sqlite: Database.Database;

beforeAll(async () => {
  delete (globalThis as unknown as { __db?: unknown }).__db;
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  migrate(drizzle(sqlite, { schema }), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  const db = drizzle(sqlite, { schema });
  await db.insert(schema.users).values([{ id: USER, timezone: "Asia/Tehran", locale: "fa" }]);
  await seedKnowledgeArticles(db);

  listRoute = await import("@/app/api/v1/knowledge/articles/route");
  slugRoute = await import("@/app/api/v1/knowledge/articles/[slug]/route");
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

function withSession(req: Request): Request {
  req.headers.set("cookie", `${SESSION_COOKIE}=${createSessionToken(USER)}`);
  return req;
}

describe("knowledge routes (P5-T04)", () => {
  it("requires a session", async () => {
    expect(
      (await listRoute.GET(new Request("http://localhost/api/v1/knowledge/articles"))).status,
    ).toBe(401);
    expect(
      (
        await slugRoute.GET(
          new Request("http://localhost/api/v1/knowledge/articles/x"),
          { params: Promise.resolve({ slug: "x" }) },
        )
      ).status,
    ).toBe(401);
  });

  it("lists articles with categories and counts", async () => {
    cookieJar.set(SESSION_COOKIE, createSessionToken(USER));
    const res = await listRoute.GET(
      withSession(new Request("http://localhost/api/v1/knowledge/articles")),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.articles).toHaveLength(KNOWLEDGE_SEED.length);
    expect(body.categories).toEqual(
      expect.arrayContaining([
        "calories",
        "protein",
        "fiber",
        "bmr_tdee",
        "water",
        "exercise_form",
      ]),
    );
    const total = Object.values<number>(body.counts).reduce((a, b) => a + b, 0);
    expect(total).toBe(KNOWLEDGE_SEED.length);
  });

  it("filters by category and validates it", async () => {
    cookieJar.set(SESSION_COOKIE, createSessionToken(USER));
    const filtered = await listRoute.GET(
      withSession(new Request("http://localhost/api/v1/knowledge/articles?category=fiber")),
    );
    expect(filtered.status).toBe(200);
    const body = await filtered.json();
    expect(body.articles.length).toBeGreaterThan(0);
    expect(body.articles.every((a: { category: string }) => a.category === "fiber")).toBe(true);

    const bad = await listRoute.GET(
      withSession(new Request("http://localhost/api/v1/knowledge/articles?category=bogus")),
    );
    expect(bad.status).toBe(422);
  });

  it("searches and reads a full article by slug", async () => {
    cookieJar.set(SESSION_COOKIE, createSessionToken(USER));
    const search = await listRoute.GET(
      withSession(new Request("http://localhost/api/v1/knowledge/articles?search=آب")),
    );
    expect(search.status).toBe(200);
    const searchBody = await search.json();
    expect(searchBody.articles.length).toBeGreaterThan(0);

    const slug = KNOWLEDGE_SEED[0].slug;
    const full = await slugRoute.GET(
      withSession(new Request(`http://localhost/api/v1/knowledge/articles/${slug}`)),
      { params: Promise.resolve({ slug }) },
    );
    expect(full.status).toBe(200);
    const fullBody = await full.json();
    expect(fullBody.article.slug).toBe(slug);
    expect(fullBody.article.bodyFa.length).toBeGreaterThan(0);

    const missing = await slugRoute.GET(
      withSession(new Request("http://localhost/api/v1/knowledge/articles/nope")),
      { params: Promise.resolve({ slug: "nope" }) },
    );
    expect(missing.status).toBe(404);
  });
});
