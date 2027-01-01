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
import { buildGenericMessages, generateAssistantText, GENERIC_TEXT_STYLE_FA } from "./ai-text";
import type { AiMessage } from "@/server/ai-gateway";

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

describe("P4-T09 — multi-turn context and text style", () => {
  it("exposes a non-empty style note that forbids fabrication", () => {
    expect(GENERIC_TEXT_STYLE_FA.length).toBeGreaterThan(0);
    expect(GENERIC_TEXT_STYLE_FA).toContain("جعل");
  });

  it("puts the style note first and the new question last", () => {
    const messages = buildGenericMessages({ userId: USER, question: "سئوال جدید" });
    expect(messages[0].role).toBe("system");
    expect(messages[0].content).toBe(GENERIC_TEXT_STYLE_FA);
    expect(messages[messages.length - 1]).toEqual({ role: "user", content: "سئوال جدید" });
  });

  it("includes prior conversation turns in chronological order", () => {
    const recent: AiMessage[] = [
      { role: "user", content: "سئوال اول" },
      { role: "assistant", content: "پاسخ اول" },
      { role: "user", content: "سئوال دوم" },
    ];
    const messages = buildGenericMessages({ userId: USER, question: "سئوال سوم", recentMessages: recent });
    const prior = messages.slice(1, -1);
    expect(prior).toEqual([
      { role: "user", content: "سئوال اول" },
      { role: "assistant", content: "پاسخ اول" },
      { role: "user", content: "سئوال دوم" },
    ]);
    expect(messages[messages.length - 1]).toEqual({ role: "user", content: "سئوال سوم" });
  });

  it("caps the conversation context to a bounded number of turns", () => {
    const recent: AiMessage[] = Array.from({ length: 20 }, (_, i) => ({
      role: "user" as const,
      content: `turn ${i}`,
    }));
    const messages = buildGenericMessages({ userId: USER, question: "latest", recentMessages: recent });
    // style + (at most 6 prior) + question
    expect(messages.length).toBeLessThanOrEqual(1 + 6 + 1);
    expect(messages[messages.length - 1]).toEqual({ role: "user", content: "latest" });
  });

  it("generates a reply that reflects multi-turn context in simulated mode", async () => {
    const reply = await generateAssistantText({
      userId: USER,
      question: "و بعد چطور؟",
      recentMessages: [
        { role: "user", content: "از کجا شروع کنم؟" },
        { role: "assistant", content: "برای شروع، پروفایل خود را کامل کنید." },
      ],
    });
    expect(reply.label).toBe("پیشنهاد AI");
    // The simulator notes the prior turns, proving context was passed.
    expect(reply.text).toContain("گفتگوی قبلی");
  });
});
