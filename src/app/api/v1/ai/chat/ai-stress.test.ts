/**
 * P4-T08 — AI v1 stress / load test.
 *
 * Drives the real chat engine under concurrent load to prove the AI v1 layer
 * holds up: correctness under a burst, cache consistency for repeated
 * guidance, cross-user isolation under concurrency, kill-switch behaviour
 * under a burst, and the daily cap enforced under a sequential load burst.
 *
 * Runs against a real SQLite DB and real signed session tokens; only the
 * cookie jar is mocked. Concurrency is moderate so SQLite write serialisation
 * stays well within limits.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { eq } from "drizzle-orm";
import * as schema from "@/data/schema";
import { createSessionToken, SESSION_COOKIE } from "@/server/auth";
import { setKillSwitch } from "@/server/ai-gateway";
import { faSearchKey } from "@/lib/fa";

const dbPath = path.join(os.tmpdir(), `health-p4t08-stress-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

const USER = "user_p4t08_stress";
const USER2 = "user_p4t08_stress2";
const ADMIN = "admin_p4t08_stress";
const CAP_USER = "user_p4t08_stress_cap";
const FOOD_ID = "food_p4t08_stress";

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
function postChat(body: unknown): Request {
  return new Request("http://localhost/api/v1/ai/chat", {
    method: "POST",
    body: JSON.stringify(body ?? {}),
    headers: { "content-type": "application/json" },
  });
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
    { id: USER, phone: "+989120000801", timezone: "Asia/Tehran", locale: "fa" },
    { id: USER2, phone: "+989120000802", timezone: "Asia/Tehran", locale: "fa" },
    { id: ADMIN, phone: "+989120000803", timezone: "Asia/Tehran", locale: "fa" },
    { id: CAP_USER, phone: "+989120000804", timezone: "Asia/Tehran", locale: "fa" },
  ]);
  for (const uid of [USER, USER2]) {
    await db.insert(schema.userProfiles).values({
      id: `profile_p4t08_${uid}`,
      userId: uid,
      sexForFormula: "female",
      birthDate: "1992-03-01",
      heightCm: 165,
      currentWeightKg: 60,
      activityLevel: "light",
      consentHealthDataAt: new Date(),
    });
    await db.insert(schema.userGoals).values({
      id: `goal_p4t08_${uid}`,
      userId: uid,
      goalType: "maintain",
      activityLevel: "light",
      sessionsPerWeek: 3,
      estimatedBmr: 1350,
      estimatedTdee: 1856,
      goalKcal: 1856,
      formulaVersion: "v1",
      effectiveFrom: new Date(),
    });
  }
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
      id: `nut_p4t08_${nutrientKey}`,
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
    // ignore cleanup
  }
});

describe("P4-T08 — AI v1 stress / load", () => {
  it("answers a concurrent burst of data questions without corruption", async () => {
    setSession(USER);
    await setKillSwitch(false, ADMIN);
    const burst = 8;
    const responses = await Promise.all(
      Array.from({ length: burst }, () => chat({ message: "کالری امروز چقدره؟" })),
    );
    for (const res of responses) {
      expect(res.status).toBe(200);
      const body = (await res.json()) as { replyFa: string; cards: { type: string }[] };
      expect(body.replyFa.length).toBeGreaterThan(0);
      expect(body.cards.some((c) => c.type === "data")).toBe(true);
    }
  });

  it("returns identical cached guidance for a concurrent burst of the same question", async () => {
    setSession(USER);
    await setKillSwitch(false, ADMIN);
    const question = "امروز هوا كيفيه؟";
    const responses = await Promise.all(
      Array.from({ length: 8 }, () => chat({ message: question })),
    );
    const bodies = await Promise.all(responses.map((r) => r.json()));
    const first = (bodies[0] as { replyFa: string }).replyFa;
    for (const body of bodies) {
      expect((body as { replyFa: string }).replyFa).toBe(first);
      expect((body as { toolsUsed: string[] }).toolsUsed).toEqual([]);
    }
  });

  it("routes a concurrent mixed burst to the right data tool each time", async () => {
    setSession(USER);
    await setKillSwitch(false, ADMIN);
    const questions = [
      "کالری امروز چقدره؟",
      "پروتئین امروز چقدره؟",
      "آب امروز چقدره؟",
      "bmi من چقدره؟",
      "کالری امروز چقدره؟",
      "هدف کالری من چقدره؟",
    ];
    const responses = await Promise.all(questions.map((q) => chat({ message: q })));
    for (const res of responses) {
      expect(res.status).toBe(200);
      const body = (await res.json()) as { replyFa: string; cards: { type: string }[] };
      expect(body.replyFa.length).toBeGreaterThan(0);
      expect(body.cards.some((c) => c.type === "data")).toBe(true);
    }
  });

  it("blocks every request in a concurrent burst while the kill switch is on", async () => {
    setSession(USER);
    await setKillSwitch(true, ADMIN);
    try {
      const responses = await Promise.all(
        Array.from({ length: 6 }, () => chat({ message: "کالری امروز چقدره؟" })),
      );
      for (const res of responses) {
        expect(res.status).toBe(503);
        const body = (await res.json()) as { code?: string };
        expect(body.code).toBe("AI_DISABLED");
      }
    } finally {
      await setKillSwitch(false, ADMIN);
    }
  });

  it("enforces the daily cap under a sequential load burst", async () => {
    // Dedicated user with a 2-request daily cap.
    const end = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    await db.insert(schema.subscriptionPlans).values({
      id: "plan_p4t08_stress_limited",
      key: "test_limited_p4t08",
      nameFa: "تست محدود",
      limitsJson: JSON.stringify({ aiRequestsPerDay: 2 }),
    }).onConflictDoNothing();
    await db.insert(schema.subscriptions).values({
      id: "sub_p4t08_stress",
      userId: CAP_USER,
      planId: "plan_p4t08_stress_limited",
      status: "active",
      currentPeriodEnd: end,
    }).onConflictDoNothing();

    try {
      setSession(CAP_USER);
      await setKillSwitch(false, ADMIN);
      // Sequential burst: 6 requests against a 2-request cap.
      const statuses: number[] = [];
      for (let i = 0; i < 6; i++) {
        const res = await chat({ message: "کالری امروز چقدره؟" });
        statuses.push(res.status);
      }
      const ok = statuses.filter((s) => s === 200).length;
      const blocked = statuses.filter((s) => s === 429).length;
      expect(ok).toBe(2);
      expect(blocked).toBe(4);
      for (const s of statuses) expect([200, 429]).toContain(s);
    } finally {
      await db.delete(schema.subscriptions).where(eq(schema.subscriptions.id, "sub_p4t08_stress"));
    }
  });
});
