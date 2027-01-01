/**
 * P4-T08 — the generic text-generation capability (direct unit test).
 *
 * generateAssistantText is the reusable entry point that turns a free-form
 * Persian question into a natural-language answer through the gateway. In
 * simulated mode it must return a safe, well-formed ChatReply: labelled as
 * an AI suggestion, with an info card only, no data card, no tools, and
 * non-empty smoothed text.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "@/data/schema";
import { generateAssistantText } from "./ai-text";

const dbPath = path.join(os.tmpdir(), `health-p4t08-text-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

const USER = "user_p4t08_text";

let sqlite: Database.Database;

beforeAll(async () => {
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  migrate(drizzle(sqlite, { schema }), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  await drizzle(sqlite, { schema }).insert(schema.users).values([
    { id: USER, phone: "+989120000811", timezone: "Asia/Tehran", locale: "fa" },
  ]);
});

afterAll(() => {
  try {
    sqlite.close();
    fs.rmSync(dbPath, { force: true });
  } catch {
    // ignore cleanup
  }
});

describe("P4-T08 — generic text generation", () => {
  it("produces a safe, well-formed reply for a free-form question", async () => {
    const reply = await generateAssistantText({
      userId: USER,
      question: "برای کاهش وزن چگونه کمک می‌کنی؟",
    });
    expect(reply.label).toBe("پیشنهاد AI");
    expect(reply.toolsUsed).toEqual([]);
    expect(reply.sources).toEqual([]);
    expect(reply.actions).toEqual([]);
    expect(reply.confidence).toBeNull();
    expect(reply.cards).toHaveLength(1);
    expect(reply.cards[0].type).toBe("info");
    expect(reply.text.length).toBeGreaterThan(0);
  });

  it("carries no data card, so a generated answer can never look like a result", async () => {
    const reply = await generateAssistantText({
      userId: USER,
      question: "کالری چیست؟",
    });
    expect(reply.cards.every((c) => c.type !== "data")).toBe(true);
  });

  it("accepts optional conversation context without throwing", async () => {
    const reply = await generateAssistantText({
      userId: USER,
      question: "برای امروز چه پیشنهادی دارید؟",
      contextNotes: "Recent data: user logged meals today.",
    });
    expect(reply.label).toBe("پیشنهاد AI");
    expect(reply.text.length).toBeGreaterThan(0);
  });
});
