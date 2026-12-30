/**
 * P4-T02 — the AI tools / actions HTTP routes (real SQLite, real handlers).
 *
 *   GET  /api/v1/ai/tools                      → the 12-tool catalogue
 *   POST /api/v1/ai/tools/{toolId}/execute     → run a tool (writes propose)
 *   POST /api/v1/ai/actions/{actionId}/confirm → confirm or reject a proposal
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
import { eq } from "drizzle-orm";
import * as schema from "@/data/schema";
import { createSessionToken, SESSION_COOKIE } from "@/server/auth";
import { faSearchKey } from "@/lib/fa";

const dbPath = path.join(os.tmpdir(), `health-p4t02-routes-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

const USER = "user_p4t02_routes";
const OTHER = "user_p4t02_routes_other";
const FOOD_ID = "food_p4t02_routes_adas";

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

type ToolsRoute = typeof import("@/app/api/v1/ai/tools/route");
type ExecuteRoute = typeof import("@/app/api/v1/ai/tools/[toolId]/execute/route");
type ConfirmRoute = typeof import("@/app/api/v1/ai/actions/[actionId]/confirm/route");
let toolsRoute: ToolsRoute;
let executeRoute: ExecuteRoute;
let confirmRoute: ConfirmRoute;
let sqlite: Database.Database;
let db: ReturnType<typeof drizzle<typeof schema>>;

function setSession(userId: string) {
  cookieJar.set(SESSION_COOKIE, createSessionToken(userId));
}

function clearSession() {
  cookieJar.clear();
}

function postJson(url: string, body: unknown): Request {
  return new Request(url, {
    method: "POST",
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
    { id: USER, phone: "+989120000301", timezone: "Asia/Tehran", locale: "fa" },
    { id: OTHER, phone: "+989120000302", timezone: "Asia/Tehran", locale: "fa" },
  ]);
  await db.insert(schema.userProfiles).values({
    id: "profile_p4t02_routes",
    userId: USER,
    sexForFormula: "female",
    birthDate: "1995-06-01",
    heightCm: 165,
    currentWeightKg: 60,
    activityLevel: "light",
    consentHealthDataAt: new Date(),
  });
  await db.insert(schema.userGoals).values({
    id: "goal_p4t02_routes",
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
    ["fiber_g", 7.8, "g"],
  ] as const) {
    await db.insert(schema.foodNutrients).values({
      id: `nut_routes_${nutrientKey}`,
      foodItemId: FOOD_ID,
      nutrientKey,
      amountPer100g: amount,
      unit,
    });
  }
  await db.insert(schema.foodPortions).values({
    id: "portion_p4t02_routes",
    foodItemId: FOOD_ID,
    unit: "serving",
    labelFa: "یک پرس",
    gramsPerUnit: 250,
    isDefault: true,
  });

  toolsRoute = await import("@/app/api/v1/ai/tools/route");
  executeRoute = await import("@/app/api/v1/ai/tools/[toolId]/execute/route");
  confirmRoute = await import("@/app/api/v1/ai/actions/[actionId]/confirm/route");
});

afterAll(async () => {
  sqlite.close();
  fs.rmSync(dbPath, { force: true });
});

describe("GET /api/v1/ai/tools", () => {
  it("refuses unauthenticated calls", async () => {
    clearSession();
    expect((await toolsRoute.GET()).status).toBe(401);
  });

  it("returns the 12-tool catalogue", async () => {
    setSession(USER);
    const res = await toolsRoute.GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.tools).toHaveLength(12);
    const writeTools = body.tools.filter((t: { kind: string }) => t.kind === "write");
    expect(writeTools).toHaveLength(3);
  });
});

describe("POST /api/v1/ai/tools/{toolId}/execute", () => {
  it("refuses unauthenticated calls", async () => {
    clearSession();
    const res = await executeRoute.POST(postJson("http://x/api/v1/ai/tools/get_user_profile/execute", {}), {
      params: Promise.resolve({ toolId: "get_user_profile" }),
    });
    expect(res.status).toBe(401);
  });

  it("rejects a non-object body with 422", async () => {
    setSession(USER);
    const res = await executeRoute.POST(
      new Request("http://x", { method: "POST", body: JSON.stringify([1, 2]), headers: { "content-type": "application/json" } }),
      { params: Promise.resolve({ toolId: "get_user_profile" }) },
    );
    expect(res.status).toBe(422);
  });

  it("reports unknown tools with 400", async () => {
    setSession(USER);
    const res = await executeRoute.POST(postJson("http://x", {}), {
      params: Promise.resolve({ toolId: "nope" }),
    });
    expect(res.status).toBe(400);
  });

  it("executes read tools immediately", async () => {
    setSession(USER);
    const res = await executeRoute.POST(postJson("http://x", {}), {
      params: Promise.resolve({ toolId: "calculate_energy" }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.result).toMatchObject({ goalKcal: 1856, source: "goal_snapshot" });
  });

  it("returns a pending proposal for write tools without writing", async () => {
    setSession(USER);
    const res = await executeRoute.POST(
      postJson("http://x", { description: "عدس‌پلو", amountGrams: 200, mealType: "lunch" }),
      { params: Promise.resolve({ toolId: "log_food" }) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.actionId).toBeTruthy();
    expect(body.result.proposal.nameFa).toBe("عدس‌پلو");

    const meals = await db.select({ id: schema.mealLogs.id }).from(schema.mealLogs);
    expect(meals).toHaveLength(0);
  });
});

describe("POST /api/v1/ai/actions/{actionId}/confirm", () => {
  async function draftAction(toolId: string, args: unknown): Promise<string> {
    const res = await executeRoute.POST(postJson("http://x", args), {
      params: Promise.resolve({ toolId }),
    });
    return (await res.json()).result.actionId as string;
  }

  it("refuses unauthenticated calls", async () => {
    clearSession();
    const res = await confirmRoute.POST(postJson("http://x", {}), {
      params: Promise.resolve({ actionId: "any" }),
    });
    expect(res.status).toBe(401);
  });

  it("confirms a proposal and executes the write", async () => {
    setSession(USER);
    const actionId = await draftAction("log_food", { description: "عدس‌پلو", amountGrams: 200, mealType: "lunch" });
    const res = await confirmRoute.POST(postJson("http://x", {}), {
      params: Promise.resolve({ actionId }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.action.status).toBe("confirmed");
    const meals = await db.select({ id: schema.mealLogs.id }).from(schema.mealLogs);
    expect(meals).toHaveLength(1);
  });

  it("rejects a proposal with confirm: false", async () => {
    setSession(USER);
    const actionId = await draftAction("log_water", { amountMl: 200 });
    const res = await confirmRoute.POST(postJson("http://x", { confirm: false }), {
      params: Promise.resolve({ actionId }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()).action.status).toBe("rejected");
    const waters = await db.select({ id: schema.waterLogs.id }).from(schema.waterLogs).where(eq(schema.waterLogs.userId, USER));
    expect(waters).toHaveLength(0);
  });

  it("returns 404 for unknown actions", async () => {
    setSession(USER);
    const res = await confirmRoute.POST(postJson("http://x", {}), {
      params: Promise.resolve({ actionId: "does-not-exist" }),
    });
    expect(res.status).toBe(404);
  });

  it("returns 404 for another user's action", async () => {
    setSession(USER);
    const actionId = await draftAction("log_water", { amountMl: 100 });
    setSession(OTHER);
    const res = await confirmRoute.POST(postJson("http://x", {}), {
      params: Promise.resolve({ actionId }),
    });
    expect(res.status).toBe(404);
  });

  it("returns 409 when the action is already resolved", async () => {
    setSession(USER);
    const actionId = await draftAction("log_water", { amountMl: 100 });
    expect((await confirmRoute.POST(postJson("http://x", {}), { params: Promise.resolve({ actionId }) })).status).toBe(200);
    const again = await confirmRoute.POST(postJson("http://x", {}), { params: Promise.resolve({ actionId }) });
    expect(again.status).toBe(409);
  });
});
