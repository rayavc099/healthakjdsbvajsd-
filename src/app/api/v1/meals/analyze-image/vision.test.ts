/**
 * P4-T04 — the real vision analysis in the photo flow (real SQLite, real
 * route handler, MOCKED gateway — the provider itself is not reachable in
 * the sandbox, so only `analyzeImage` is stubbed with canned model answers).
 *
 *   POST /api/v1/meals/analyze-image  with a photo and NO dish
 *     → the gateway's vision model names the dish
 *     → the proposal is built from that dish's REAL ingredients (source:
 *       "model") and nothing is logged until the user confirms
 *     → non-food / unreadable / unknown-dish / simulated answers are
 *       answered safely with the manual path kept open
 *
 * The gateway is stubbed because the sandbox has no provider key; every
 * OTHER gateway rule (kill switch, cap) is exercised through its real
 * code paths in the ai-routes tests. Here the mock stands in for the
 * provider only.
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

const dbPath = path.join(os.tmpdir(), `health-p4t04-vision-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

const USER = "user_p4t04_vision";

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

/** Canned gateway answers, swapped per test. */
const gatewayStub = vi.hoisted(() => ({ analyzeImage: vi.fn() }));

vi.mock("@/server/ai-gateway", () => ({
  analyzeImage: (...args: unknown[]) => gatewayStub.analyzeImage(...args),
}));

type RouteModule = typeof import("@/app/api/v1/meals/analyze-image/route");
let analyzeRoute: RouteModule;
let sqlite: Database.Database;
let db: ReturnType<typeof drizzle<typeof schema>>;

const JPEG_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9,
]);

function photoForm(): Request {
  const form = new FormData();
  const file = new File([JPEG_BYTES as unknown as BlobPart], "plate.jpg", {
    type: "image/jpeg",
  });
  form.append("image", file);
  return new Request("http://localhost/api/v1/meals/analyze-image", {
    method: "POST",
    body: form,
  });
}

/** A live gateway answer that names the dish "عدسی" (a seeded recipe). */
function liveDishAnswer(dishNameFa: string, confidence: number) {
  return {
    ok: true,
    simulated: false,
    content: JSON.stringify({ dishNameFa, isFood: true, confidence }),
    analysis: { dishNameFa, isFood: true, confidence },
    parsed: true,
    requestId: "req-vision",
    provider: "test-provider",
    model: "test-vision-model",
    mode: "live",
    tokensIn: 10,
    tokensOut: 20,
    costMicroUsd: 0,
    latencyMs: 5,
  };
}

beforeAll(async () => {
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  migrate(drizzle(sqlite, { schema }), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  db = drizzle(sqlite, { schema });

  const { SOURCES } = await import("@/data/seed-data");
  for (const s of SOURCES) await db.insert(schema.foodSources).values(s).onConflictDoNothing();
  const { seedFoods } = await import("@/data/food-seed-runner");
  await seedFoods(db);
  const { seedRecipes } = await import("@/data/recipe-seed-runner");
  await seedRecipes(db);

  await db.insert(schema.users).values({
    id: USER,
    phone: "09120000021",
    passwordHash: "x",
    timezone: "Asia/Tehran",
  });
  await db.insert(schema.subscriptionPlans).values({
    id: "plan_p4t04_vision",
    key: "premium",
    nameFa: "ویژه",
    priceMonthlyToman: null,
    priceYearlyToman: null,
    limitsJson: JSON.stringify({ photoAnalysesPerDay: 20 }),
    sortOrder: 1,
    isActive: true,
  });
  await db.insert(schema.subscriptions).values({
    id: "sub_p4t04_vision",
    userId: USER,
    planId: "plan_p4t04_vision",
    status: "active",
    startedAt: new Date(),
    currentPeriodStart: new Date(),
    currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
  });

  const { createSessionToken, SESSION_COOKIE } = await import("@/server/auth");
  cookieJar.set(SESSION_COOKIE, createSessionToken(USER));

  analyzeRoute = await import("@/app/api/v1/meals/analyze-image/route");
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

describe("P4-T04 — the vision analysis path", () => {
  it("builds the proposal from the dish the model named, with source model", async () => {
    gatewayStub.analyzeImage.mockResolvedValueOnce(liveDishAnswer("عدسی", 0.87));

    const res = await analyzeRoute.POST(photoForm());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.proposal.source).toBe("model");
    expect(body.proposal.dishNameFa).toBe("عدسی");
    expect(body.proposal.confidence).toBe(0.87);
    expect(body.proposal.modelVersion).toBe("vision-gateway");
    // The components come from the recipe's REAL ingredients, never from
    // the model's own numbers.
    expect(body.proposal.components.length).toBeGreaterThan(0);
    expect(body.proposal.components.every((c: { amountGrams: number }) => c.amountGrams > 0)).toBe(true);
    // The proposal still carries no nutrition and asks the hidden questions.
    expect(body.proposal.warnings.length).toBeGreaterThan(0);

    // The photo was stored, tied to the identified recipe.
    const [photo] = await db
      .select()
      .from(schema.mealPhotos)
      .where(eq(schema.mealPhotos.userId, USER));
    expect(photo).toBeTruthy();
    expect(photo!.recipeId).toBeTruthy();

    // Nothing is logged — the meal appears only after confirmation.
    const meals = await db.select().from(schema.mealLogs).where(eq(schema.mealLogs.userId, USER));
    expect(meals).toHaveLength(0);
  });

  it("answers safely when the model says the photo is not food", async () => {
    gatewayStub.analyzeImage.mockResolvedValueOnce({
      ok: true,
      simulated: false,
      content: JSON.stringify({ dishNameFa: null, isFood: false, confidence: 0.95 }),
      analysis: { dishNameFa: null, isFood: false, confidence: 0.95 },
      parsed: true,
      requestId: "req-vision",
      provider: "test-provider",
      model: "test-vision-model",
      mode: "live",
      tokensIn: 10,
      tokensOut: 10,
      costMicroUsd: 0,
      latencyMs: 5,
    });

    const res = await analyzeRoute.POST(photoForm());
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.code).toBe("PHOTO_NOT_FOOD");
    expect(body.messageFa).toContain("غذا");
  });

  it("answers safely when the model's answer is not readable JSON", async () => {
    gatewayStub.analyzeImage.mockResolvedValueOnce({
      ok: true,
      simulated: false,
      content: "یک تکه متن بدون JSON",
      analysis: null,
      parsed: false,
      requestId: "req-vision",
      provider: "test-provider",
      model: "test-vision-model",
      mode: "live",
      tokensIn: 10,
      tokensOut: 5,
      costMicroUsd: 0,
      latencyMs: 5,
    });

    const res = await analyzeRoute.POST(photoForm());
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.code).toBe("VISION_UNREADABLE");
  });

  it("asks for a manual dish when the model names a dish outside the library", async () => {
    gatewayStub.analyzeImage.mockResolvedValueOnce(liveDishAnswer("غذای ناشناخته‌ی عجیب", 0.7));

    const res = await analyzeRoute.POST(photoForm());
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.code).toBe("DISH_NOT_IN_LIBRARY");
    expect(body.messageFa).toContain("غذای ناشناخته‌ی عجیب");
  });

  it("refuses the request when the kill switch is active", async () => {
    gatewayStub.analyzeImage.mockResolvedValueOnce({
      ok: false,
      code: "AI_DISABLED",
      messageFa: "هوش مصنوعی موقتاً خاموش است.",
      requestId: "req-vision",
      provider: "killed",
      model: "-",
      mode: "simulated",
      tokensIn: 0,
      tokensOut: 0,
      costMicroUsd: 0,
      latencyMs: null,
    });

    const res = await analyzeRoute.POST(photoForm());
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.code).toBe("AI_DISABLED");
    expect(body.messageFa).toContain("خاموش");
  });

  it("reports when the daily photo cap is exhausted", async () => {
    gatewayStub.analyzeImage.mockResolvedValueOnce({
      ok: false,
      code: "AI_LIMIT_EXCEEDED",
      messageFa: "سقفی از مصرف هوش مصنوعی برای امروز به پایان رسیده.",
      requestId: "req-vision",
      provider: "gateway",
      model: "-",
      mode: "live",
      tokensIn: 0,
      tokensOut: 0,
      costMicroUsd: 0,
      latencyMs: null,
    });

    const res = await analyzeRoute.POST(photoForm());
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.code).toBe("AI_LIMIT_EXCEEDED");
  });

  it("keeps the manual path: a user-picked dish never calls the vision model", async () => {
    const recipes = await db
      .select({ id: schema.recipes.id, titleFa: schema.recipes.titleFa })
      .from(schema.recipes)
      .limit(1);
    const recipe = recipes[0];
    expect(recipe).toBeTruthy();

    gatewayStub.analyzeImage.mockClear();
    const form = new FormData();
    const file = new File([JPEG_BYTES as unknown as BlobPart], "plate.jpg", {
      type: "image/jpeg",
    });
    form.append("image", file);
    form.append("recipeId", recipe!.id);
    const res = await analyzeRoute.POST(
      new Request("http://localhost/api/v1/meals/analyze-image", {
        method: "POST",
        body: form,
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.proposal.source).toBe("simulator");
    // The gateway was never asked: the user's own selection is authoritative.
    expect(gatewayStub.analyzeImage).not.toHaveBeenCalled();
  });
});
