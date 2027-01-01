/**
 * P4-T07 — end-to-end error strategy and character smoothing.
 *
 * The chat router's data path is a deterministic local router, so to drive
 * the AI-failure path we mock the tool executor: when the photo tool fails
 * with an AI error code, the assistant must return one honest, safe reply
 * (no data card, no tool, no fabricated number) instead of a raw error.
 * We also verify the display-time Persian character smoothing is applied.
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

const dbPath = path.join(os.tmpdir(), `health-p4t07-err-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

const USER = "user_p4t07_err";

const cookieJar = new Map<string, string>();

// Control what the tool executor returns for each test.
type ToolOutcome = { ok: true; data: unknown } | { ok: false; code: string; messageFa: string };
let toolOutcome: ToolOutcome = { ok: true, data: {} };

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

vi.mock("@/server/ai-tools", () => ({
  executeAiTool: vi.fn(async () => toolOutcome),
}));

type ChatRoute = typeof import("@/app/api/v1/ai/chat/route");
let chatRoute: ChatRoute;
let sqlite: Database.Database;

function setSession(userId: string) {
  cookieJar.set(SESSION_COOKIE, createSessionToken(userId));
}
function postChat(body: unknown): Request {
  return new Request("http://localhost/api/v1/ai/chat", {
    method: "POST",
    body: JSON.stringify(body ?? {}),
    headers: { "content-type": "application/json" },
  });
}

beforeAll(async () => {
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  migrate(drizzle(sqlite, { schema }), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  await drizzle(sqlite, { schema }).insert(schema.users).values([
    { id: USER, phone: "+989120000701", timezone: "Asia/Tehran", locale: "fa" },
  ]);
  chatRoute = await import("@/app/api/v1/ai/chat/route");
});

afterAll(() => {
  try {
    sqlite.close();
    fs.rmSync(dbPath, { force: true });
  } catch {
    // ignore cleanup
  }
});

describe("P4-T07 — AI error strategy + character smoothing (chat)", () => {
  it("returns a graceful, honest reply when the photo tool fails with an AI error", async () => {
    toolOutcome = { ok: false, code: "AI_PROVIDER_UNREACHABLE", messageFa: "خطا" };
    setSession(USER);
    const res = await chatRoute.POST(
      postChat({ message: "", imageBase64: "iVBOR", mimeType: "image/png" }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.label).toBe("پیشنهاد AI");
    expect(body.toolsUsed).toEqual([]);
    expect(body.cards).toHaveLength(1);
    expect(body.cards[0].type).toBe("info");
    expect(body.replyFa).toContain("Provider");
    expect(body.replyFa).not.toMatch(/\d/);
  });

  it("returns a graceful reply for a provider timeout", async () => {
    toolOutcome = { ok: false, code: "AI_PROVIDER_TIMEOUT", messageFa: "timeout" };
    setSession(USER);
    const res = await chatRoute.POST(
      postChat({ message: "", imageBase64: "iVBOR", mimeType: "image/png" }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.label).toBe("پیشنهاد AI");
    expect(body.toolsUsed).toEqual([]);
    expect(body.replyFa).toContain("زمان");
  });

  it("smoothes ASCII quotes and spacing in the photo analysis text", async () => {
    toolOutcome = {
      ok: true,
      data: {
        simulated: false,
        content: 'كالری  "۱۵۰۰"  است و  پروتئین "۸ گرم"',
        analysis: {},
        parsed: false,
        provider: "test",
        model: "test",
        noteFa: null,
      },
    };
    setSession(USER);
    const res = await chatRoute.POST(
      postChat({ message: "", imageBase64: "iVBOR", mimeType: "image/png" }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    // The card value is the smoothed analysis text.
    expect(body.cards[0].value).toBe("کالری «۱۵۰۰» است و پروتئین «۸ گرم»");
  });

  it("keeps a non-AI tool failure on the guidance path", async () => {
    toolOutcome = { ok: false, code: "NOT_FOUND", messageFa: "یاده‌شده یافت نشد." };
    setSession(USER);
    const res = await chatRoute.POST(
      postChat({ message: "", imageBase64: "iVBOR", mimeType: "image/png" }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    // Not an AI error code → keeps the photo-specific guidance note.
    expect(body.label).toBe("پیشنهاد AI");
    expect(body.cards[0].type).toBe("info");
    expect(body.cards[0].title).toBe("تحلیل تصویر");
  });
});
