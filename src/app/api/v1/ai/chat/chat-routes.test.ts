/**
 * P4-T03 — the Persian chat assistant routes (real SQLite, real handlers).
 *
 *   POST /api/v1/ai/chat?conversationId=… — one chat turn
 *   GET  /api/v1/ai/chat?conversationId=… — conversation history
 *
 * Sessions are real signed tokens; only the cookie jar is mocked.
 * Coverage: auth, kill switch, AI budget, read intents (kcal / macros /
 * water / BMI / energy / search), write intents (propose only — confirm
 * goes through the P4-T02 flow), guidance fallback, history persistence
 * and ownership.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { and, eq } from "drizzle-orm";
import * as schema from "@/data/schema";
import { createSessionToken, SESSION_COOKIE } from "@/server/auth";
import { setKillSwitch } from "@/server/ai-gateway";
import { faSearchKey } from "@/lib/fa";

const dbPath = path.join(os.tmpdir(), `health-p4t03-chat-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

const USER = "user_p4t03_chat";
const OTHER = "user_p4t03_chat_other";
const ADMIN = "admin_p4t03_chat";
const FOOD_ID = "food_p4t03_chat_adas";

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

type ChatRoute = typeof import("@/app/api/v1/ai/chat/route");
let chatRoute: ChatRoute;
let sqlite: Database.Database;
let db: ReturnType<typeof drizzle<typeof schema>>;

function setSession(userId: string) {
  cookieJar.set(SESSION_COOKIE, createSessionToken(userId));
}

function clearSession() {
  cookieJar.clear();
}

function postChat(body: unknown): Request {
  return new Request("http://localhost/api/v1/ai/chat", {
    method: "POST",
    body: JSON.stringify(body ?? {}),
    headers: { "content-type": "application/json" },
  });
}

function getChat(conversationId: string): Request {
  return new Request(`http://localhost/api/v1/ai/chat?conversationId=${conversationId}`);
}

async function chat(body: unknown) {
  return chatRoute.POST(postChat(body));
}

beforeAll(async () => {
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  migrate(drizzle(sqlite, { schema }), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  db = drizzle(sqlite, { schema });

  await db.insert(schema.users).values([
    { id: USER, phone: "+989120000401", timezone: "Asia/Tehran", locale: "fa" },
    { id: OTHER, phone: "+989120000402", timezone: "Asia/Tehran", locale: "fa" },
    { id: ADMIN, phone: "+989120000403", timezone: "Asia/Tehran", locale: "fa" },
  ]);
  await db.insert(schema.userProfiles).values({
    id: "profile_p4t03_chat",
    userId: USER,
    sexForFormula: "female",
    birthDate: "1995-06-01",
    heightCm: 165,
    currentWeightKg: 60,
    activityLevel: "light",
    consentHealthDataAt: new Date(),
  });
  await db.insert(schema.userGoals).values({
    id: "goal_p4t03_chat",
    userId: USER,
    goalType: "lose",
    activityLevel: "light",
    sessionsPerWeek: 3,
    estimatedBmr: 1350,
    estimatedTdee: 1856,
    goalKcal: 1856,
    formulaVersion: "v1",
    effectiveFrom: new Date(),
  });
  await db.insert(schema.foodItems).values({
    id: FOOD_ID,
    nameFa: "عدس‌پلو",
    nameEn: "Adas polo",
    searchKey: faSearchKey("عدس‌پلو"),
    category: "grain",
    preparationMethod: "cooked",
    verificationStatus: "verified",
  });
  for (const [nutrientKey, amount, unit] of [
    ["energy_kcal", 137.5, "kcal"],
    ["protein_g", 8.4, "g"],
    ["carbs_g", 36.4, "g"],
    ["fat_g", 3.1, "g"],
  ] as const) {
      await db.insert(schema.foodNutrients).values({
        id: `nut_chat_${nutrientKey}`,
        foodItemId: FOOD_ID,
        nutrientKey,
        amountPer100g: amount,
        unit,
      });
  }
  chatRoute = await import("@/app/api/v1/ai/chat/route");
});

afterAll(() => {
  try {
    sqlite.close();
    fs.rmSync(dbPath, { force: true });
  } catch {
    // ignore cleanup failures
  }
});

describe("P4-T03 chat routes", () => {
  it("returns 401 without a session", async () => {
    clearSession();
    const res = await chat({ message: "کالری امروز چطوره؟" });
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.code).toBe("UNAUTHORIZED");
  });

  it("returns 400 when neither message nor image is sent", async () => {
    setSession(USER);
    const res = await chat({});
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe("VALIDATION_ERROR");
  });

  it("returns 503 when the Kill Switch is active", async () => {
    setSession(USER);
    await setKillSwitch(true, ADMIN);
    try {
      const res = await chat({ message: "کالری امروز چقدره؟" });
      expect(res.status).toBe(503);
      const body = await res.json();
      expect(body.code).toBe("AI_DISABLED");
    } finally {
      await setKillSwitch(false, ADMIN);
    }
  });

  it("returns 429 when the daily AI budget is exhausted", async () => {
    setSession(USER);
    // A plan with a 1-request daily AI cap, and an active subscription.
    const end = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    await db
      .insert(schema.subscriptionPlans)
      .values({
        id: "plan_p4t03_chat_limited",
        key: "test_limited",
        nameFa: "تست محدود",
        limitsJson: JSON.stringify({ aiRequestsPerDay: 1 }),
      })
      .onConflictDoNothing();
    await db
      .insert(schema.subscriptions)
      .values({
        id: "sub_p4t03_chat",
        userId: USER,
        planId: "plan_p4t03_chat_limited",
        status: "active",
        currentPeriodEnd: end,
      })
      .onConflictDoNothing();
    // The chat turn itself consumes the first (and only) allowed request.
    const ok = await chat({ message: "کالری امروز چقدره؟" });
    expect(ok.status).toBe(200);
    const blocked = await chat({ message: "دوباره بریم" });
    expect(blocked.status).toBe(429);
    const body = await blocked.json();
    expect(body.code).toBe("AI_LIMIT_EXCEEDED");
    // Release the cap so later tests in this file are not blocked.
    await db.delete(schema.subscriptions).where(eq(schema.subscriptions.id, "sub_p4t03_chat"));
  });

  it("answers the calorie question with a real data card from stored data", async () => {
    setSession(USER);
    const res = await chat({ message: "کالری امروز چقدره؟" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.conversationId).toBeTruthy();
    expect(body.replyFa).toContain("کالری");
    expect(body.toolsUsed).toContain("get_daily_summary");
    expect(body.label).toBe("پیشنهاد AI");
    const cards = body.cards as Array<{ title: string; source: string }>;
    const kcalCard = cards.find((c) => c.title === "کالری امروز");
    expect(kcalCard?.source).toBeTruthy();
  });

  it("answers the macro question with protein/carbs/fat cards", async () => {
    setSession(USER);
    const res = await chat({ message: "پروتئین و کربوهیدرات امروزیم چطوره؟" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.toolsUsed).toContain("get_daily_summary");
    const cards = body.cards as Array<{ title: string }>;
    expect(cards.map((c) => c.title)).toEqual(expect.arrayContaining(["پروتئین امروز", "کربوهیدرات امروز", "چربی امروز"]));
  });

  it("answers the water question", async () => {
    setSession(USER);
    const res = await chat({ message: "آب امروز چقدره؟" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.toolsUsed).toContain("get_daily_summary");
    const cards = body.cards as Array<{ title: string }>;
    expect(cards.some((c) => c.title === "آب امروز")).toBe(true);
  });

  it("answers the BMI question", async () => {
    setSession(USER);
    const res = await chat({ message: "bmi من چقدره؟" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.toolsUsed).toContain("calculate_bmi");
    const cards = body.cards as Array<{ title: string }>;
    expect(cards.some((c) => c.title === "BMI")).toBe(true);
  });

  it("answers the energy question with BMR/TDEE/goal cards", async () => {
    setSession(USER);
    const res = await chat({ message: "هدف کالری و انرژی من چقدره؟" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.toolsUsed).toContain("calculate_energy");
    const cards = body.cards as Array<{ title: string }>;
    expect(cards.map((c) => c.title)).toEqual(expect.arrayContaining(["BMR", "TDEE", "هدف کالری"]));
  });

  it("searches the food database from a food query", async () => {
    setSession(USER);
    const res = await chat({ message: "جست‌وجو برای عدس‌پلو" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.toolsUsed).toContain("search_food");
    const cards = body.cards as Array<{ title: string; source: string }>;
    expect(cards.some((c) => c.title === "عدس‌پلو")).toBe(true);
    expect(cards[0].source).toBeTruthy();
  });

  it("returns a guidance reply with no cards for an unsupported question", async () => {
    setSession(USER);
    const res = await chat({ message: "امروز هوا كيفيه؟" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.toolsUsed).toEqual([]);
    expect(body.replyFa).toBeTruthy();
  });

  it("proposes a water write as a pending action and never writes directly", async () => {
    setSession(USER);
    const res = await chat({ message: "آب بنویس" });
    expect(res.status).toBe(200);
    const body = await res.json();
    const actions = body.actions as Array<{ actionId: string; toolId: string }>;
    expect(actions).toHaveLength(1);
    expect(actions[0].toolId).toBe("log_water");
    expect(actions[0].actionId).toBeTruthy();

    // Nothing written until confirmation.
    const waterEntries = await db.select().from(schema.waterLogs).where(eq(schema.waterLogs.userId, USER));
    expect(waterEntries).toHaveLength(0);
  });

  it("proposes a food write from a described food and confirms through the action route", async () => {
    setSession(USER);
    const res = await chat({ message: "برای ناهار عدس‌پلو ثبت کن" });
    expect(res.status).toBe(200);
    const body = await res.json();
    const actions = body.actions as Array<{ actionId: string; toolId: string; proposal: { nameFa: string } }>;
    expect(actions).toHaveLength(1);
    expect(actions[0].toolId).toBe("log_food");
    expect(actions[0].proposal.nameFa).toBe("عدس‌پلو");

    const confirmRoute = await import("@/app/api/v1/ai/actions/[actionId]/confirm/route");
    const confirmRes = await confirmRoute.POST(
      new Request(`http://localhost/api/v1/ai/actions/${actions[0].actionId}/confirm`, {
        method: "POST",
        body: JSON.stringify({ confirm: true }),
        headers: { "content-type": "application/json" },
      }),
      { params: Promise.resolve({ actionId: actions[0].actionId }) },
    );
    expect(confirmRes.status).toBe(200);

    const mealLogs = await db.select().from(schema.mealLogs).where(eq(schema.mealLogs.userId, USER));
    expect(mealLogs.length).toBeGreaterThan(0);
  });

  it("stores the conversation and returns history in order", async () => {
    setSession(USER);
    const res = await chat({ message: "کالری امروز چقدره؟" });
    expect(res.status).toBe(200);
    const { conversationId } = await res.json();

    const historyRes = await chatRoute.GET(getChat(conversationId));
    expect(historyRes.status).toBe(200);
    const history = await historyRes.json();
    expect(history.conversationId).toBe(conversationId);
    const roles = history.messages.map((m: { role: string }) => m.role);
    expect(roles).toContain("user");
    expect(roles).toContain("assistant");

    const [stored] = await db
      .select()
      .from(schema.aiMessages)
      .where(eq(schema.aiMessages.conversationId, conversationId));
    expect(stored).toBeTruthy();
  });

  it("returns 404 for another user's conversation", async () => {
    setSession(USER);
    const res = await chat({ message: "کالری امروز چقدره؟" });
    const { conversationId } = await res.json();
    clearSession();
    setSession(OTHER);
    const historyRes = await chatRoute.GET(getChat(conversationId));
    expect(historyRes.status).toBe(404);
    const body = await historyRes.json();
    expect(body.code).toBe("NOT_FOUND");
  });

  it("returns 400 for a missing conversationId on GET", async () => {
    setSession(USER);
    const res = await chatRoute.GET(new Request("http://localhost/api/v1/ai/chat"));
    expect(res.status).toBe(400);
  });

  it("answers danger symptoms with a medical referral, never with an AI answer", async () => {
    setSession(USER);
    const res = await chat({ message: "درد قفسه سینه دارم و تنگی نفس" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.label).toBe("ارجاع");
    expect(body.replyFa).toContain("۱۲۰");
    expect(body.toolsUsed).toEqual([]);
  });

  it("refuses diagnosis and prescription requests with a referral", async () => {
    setSession(USER);
    const res = await chat({ message: "دارو تجویز کن" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.label).toBe("ارجاع");
    expect(body.replyFa).toContain("پزشک");
  });

  it("caches repeated guidance replies within the TTL window", async () => {
    setSession(USER);
    const first = await chat({ message: "امروز هوا كيفيه؟" });
    expect(first.status).toBe(200);
    const firstBody = await first.json();
    const second = await chat({ message: "امروز هوا كيفيه؟" });
    expect(second.status).toBe(200);
    const secondBody = await second.json();
    expect(secondBody.replyFa).toBe(firstBody.replyFa);
    expect(secondBody.toolsUsed).toEqual([]);
  });

  it("answers a multi-turn follow-up with conversation context (P4-T09)", async () => {
    setSession(USER);
    const first = await chat({ message: "از کجا شروع کنم؟" });
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as { conversationId: string };

    const second = await chat({
      conversationId: firstBody.conversationId,
      message: "و بعد چطور؟",
    });
    expect(second.status).toBe(200);
    const secondBody = (await second.json()) as { replyFa: string; toolsUsed: string[] };
    // The generated follow-up is aware of the prior turn.
    expect(secondBody.replyFa).toContain("گفتگوی قبلی");
    expect(secondBody.toolsUsed).toEqual([]);
  });
});
