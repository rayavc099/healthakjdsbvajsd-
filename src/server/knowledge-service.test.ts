/**
 * P5-T04 — knowledge service tests (real SQLite, seeded articles).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "@/data/schema";
import { seedKnowledgeArticles } from "@/data/knowledge-seed-runner";
import { KNOWLEDGE_SEED } from "@/data/knowledge-seed-data";
import {
  articleCategoryCounts,
  getArticleBySlug,
  listArticles,
} from "@/server/knowledge-service";

const dbPath = path.join(os.tmpdir(), `health-p5t04-service-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

let sqlite: Database.Database;

beforeAll(async () => {
  delete (globalThis as unknown as { __db?: unknown }).__db;
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  migrate(drizzle(sqlite, { schema }), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  const db = drizzle(sqlite, { schema });
  await seedKnowledgeArticles(db);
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

describe("knowledge service (P5-T04)", () => {
  it("lists all seeded published articles", async () => {
    const articles = await listArticles();
    expect(articles.length).toBe(KNOWLEDGE_SEED.length);
    expect(articles.every((a) => a.slug && a.titleFa && a.category)).toBe(true);
    // sorted by sortOrder ascending
    const orders = articles.map((a) => a.slug);
    expect(orders).toEqual(
      [...KNOWLEDGE_SEED].sort((x, y) => x.sortOrder - y.sortOrder).map((a) => a.slug),
    );
  });

  it("filters by category and rejects invalid categories", async () => {
    const protein = await listArticles({ category: "protein" });
    expect(protein.length).toBeGreaterThan(0);
    expect(protein.every((a) => a.category === "protein")).toBe(true);

    await expect(listArticles({ category: "nope" })).rejects.toMatchObject({
      status: 422,
    });
  });

  it("searches title and summary", async () => {
    const byTitle = await listArticles({ search: "پروتئین" });
    expect(byTitle.length).toBeGreaterThan(0);
    expect(
      byTitle.some((a) => a.titleFa.includes("پروتئین") || a.summaryFa.includes("پروتئین")),
    ).toBe(true);

    const bySummary = await listArticles({ search: "BMR و TDEE" });
    expect(bySummary.length).toBeGreaterThan(0);
  });

  it("reads one article in full by slug", async () => {
    const first = KNOWLEDGE_SEED[0];
    const full = await getArticleBySlug(first.slug);
    expect(full).not.toBeNull();
    expect(full!.slug).toBe(first.slug);
    expect(full!.titleFa).toBe(first.titleFa);
    expect(full!.bodyFa).toBe(first.bodyFa);
    expect(full!.version).toBe("v1");

    const missing = await getArticleBySlug("does-not-exist");
    expect(missing).toBeNull();
  });

  it("returns category counts", async () => {
    const counts = await articleCategoryCounts();
    expect(counts.total ?? Object.values(counts).reduce((a, b) => a + b, 0)).toBe(KNOWLEDGE_SEED.length);
    for (const a of KNOWLEDGE_SEED) {
      expect(counts[a.category]).toBeGreaterThanOrEqual(1);
    }
  });
});
