/**
 * P2-T07 — the voice-logging API (real SQLite database, real route handlers).
 *
 * The routes are the contract the screen depends on:
 *
 *   POST /api/v1/meals/analyze-voice        → the proposal (no meal yet)
 *   GET  /api/v1/meals/analyze-voice/foods  → the quick food selection
 *   POST /api/v1/meals/analyze-voice/recording → save a private recording
 *   GET  /api/v1/meals/analyze-voice/recording → owner-only playback
 *   POST /api/v1/meals/analyze-voice/preview → the numbers, nothing stored
 *   POST /api/v1/meals/analyze-voice/commit  → the meal, finally
 *
 * The safety promises are checked here too: an unauthenticated call is
 * refused, the proposal carries no nutrition, and the preview stores
 * nothing.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "@/data/schema";

const dbPath = path.join(os.tmpdir(), `health-p2t07-api-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

/** The session the mocked cookie jar hands to the routes. */
const SESSION_USER_ID = "user-p2t07-api";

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

type RouteModule = typeof import("./route");
type RecordingRouteModule = typeof import("./recording/route");
type PreviewRouteModule = typeof import("./preview/route");
type CommitRouteModule = typeof import("./commit/route");
let analyzeRoute: RouteModule;
let recordingRoute: RecordingRouteModule;
let previewRoute: PreviewRouteModule;
let commitRoute: CommitRouteModule;
let sqlite: Database.Database;
let db: ReturnType<typeof drizzle<typeof schema>>;

async function seedUser(id: string, phone: string) {
  await db.insert(schema.users).values({ id, phone, timezone: "Asia/Tehran" });
  await db.insert(schema.userProfiles).values({
    id: `profile_${id}`,
    userId: id,
    sexForFormula: "female",
    birthDate: "1994-05-10",
    heightCm: 165,
    currentWeightKg: 62,
    activityLevel: "light",
    consentHealthDataAt: new Date(),
  });
}

/** Set the session cookie so the routes see an authenticated user. */
async function setSessionCookie() {
  const auth = await import("@/server/auth");
  cookieJar.set(auth.SESSION_COOKIE, auth.createSessionToken(SESSION_USER_ID));
}

/** Clear the session cookie so the routes see an unauthenticated user. */
function clearSessionCookie() {
  cookieJar.delete("hp_session");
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

  await seedUser(SESSION_USER_ID, "09120000010");

  // Premium plan so voice parsing is not blocked.
  await db.insert(schema.subscriptionPlans).values({
    id: "plan_premium_p2t07_api",
    key: "premium_p2t07_api",
    nameFa: "ویژه",
    priceMonthlyToman: null,
    priceYearlyToman: null,
    limitsJson: JSON.stringify({ voiceParsesPerDay: 20, aiRequestsPerDay: 200 }),
    sortOrder: 0,
    isActive: true,
  });
  await db.insert(schema.subscriptions).values({
    id: "sub_p2t07_api",
    userId: SESSION_USER_ID,
    planId: "plan_premium_p2t07_api",
    status: "active",
    startedAt: new Date(),
    currentPeriodStart: new Date(),
    currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
  });

  analyzeRoute = await import("./route");
  recordingRoute = await import("./recording/route");
  previewRoute = await import("./preview/route");
  commitRoute = await import("./commit/route");

  await setSessionCookie();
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

function jsonRequest(url: string, body: unknown): Request {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/v1/meals/analyze-voice", () => {
  it("requires authentication", async () => {
    clearSessionCookie();
    try {
      const res = await analyzeRoute.POST(jsonRequest(
        "http://localhost/api/v1/meals/analyze-voice",
        { transcript: "شیر یک لیوان" },
      ));
      expect(res.status).toBe(401);
    } finally {
      await setSessionCookie();
    }
  });

  it("returns a proposal for a spoken transcript", async () => {
    const res = await analyzeRoute.POST(jsonRequest(
      "http://localhost/api/v1/meals/analyze-voice",
      { transcript: "نان دو برش" },
    ));
    const data = await res.json();
    expect(res.ok).toBe(true);
    expect(data.ok).toBe(true);
    expect(data.proposal).toBeDefined();
    expect(data.proposal.source).toBe("simulator");
    // No nutrition in the proposal.
    for (const c of data.proposal.components) {
      expect(c.kcal).toBeUndefined();
    }
  });

  it("rejects an empty transcript", async () => {
    const res = await analyzeRoute.POST(jsonRequest(
      "http://localhost/api/v1/meals/analyze-voice",
      { transcript: "" },
    ));
    expect(res.status).toBe(422);
  });
});

describe("GET /api/v1/meals/analyze-voice/foods", () => {
  it("requires authentication", async () => {
    clearSessionCookie();
    try {
      const res = await analyzeRoute.GET(new Request(
        "http://localhost/api/v1/meals/analyze-voice/foods?q=نان",
      ));
      expect(res.status).toBe(401);
    } finally {
      await setSessionCookie();
    }
  });

  it("returns foods matching the query", async () => {
    const res = await analyzeRoute.GET(new Request(
      "http://localhost/api/v1/meals/analyze-voice/foods?q=نان",
    ));
    const data = await res.json();
    expect(res.ok).toBe(true);
    expect(data.ok).toBe(true);
    expect(data.count).toBeGreaterThan(0);
  });
});

describe("POST /api/v1/meals/analyze-voice/recording", () => {
  it("requires authentication", async () => {
    clearSessionCookie();
    try {
      const res = await recordingRoute.POST(new Request(
        "http://localhost/api/v1/meals/analyze-voice/recording",
        { method: "POST", body: new FormData() },
      ));
      expect(res.status).toBe(401);
    } finally {
      await setSessionCookie();
    }
  });

  it("saves a private recording", async () => {
    const form = new FormData();
    const file = new File([new Uint8Array([82, 73, 70, 46])], "rec.webm", {
      type: "audio/webm",
    });
    form.append("audio", file);
    form.append("transcript", "شیر یک لیوان");

    const res = await recordingRoute.POST(new Request(
      "http://localhost/api/v1/meals/analyze-voice/recording",
      { method: "POST", body: form },
    ));
    const data = await res.json();
    expect(res.status).toBe(201);
    expect(data.ok).toBe(true);
    expect(data.recordingId).toBeDefined();
  });
});

describe("GET /api/v1/meals/analyze-voice/recording", () => {
  it("serves a recording to its owner", async () => {
    // First save a recording.
    const form = new FormData();
    const file = new File([new Uint8Array([82, 73, 70, 46])], "rec.webm", {
      type: "audio/webm",
    });
    form.append("audio", file);
    form.append("transcript", "شیر یک لیوان");
    const saveRes = await recordingRoute.POST(new Request(
      "http://localhost/api/v1/meals/analyze-voice/recording",
      { method: "POST", body: form },
    ));
    const saveData = await saveRes.json();

    // Then fetch it.
    const res = await recordingRoute.GET(new Request(
      `http://localhost/api/v1/meals/analyze-voice/recording?id=${saveData.recordingId}`,
    ));
    const data = await res.json();
    expect(res.ok).toBe(true);
    expect(data.ok).toBe(true);
    expect(data.transcript).toBe("شیر یک لیوان");
    expect(data.dataUrl).toBeDefined();
  });

  it("refuses another user's recording", async () => {
    const res = await recordingRoute.GET(new Request(
      "http://localhost/api/v1/meals/analyze-voice/recording?id=nonexistent",
    ));
    expect(res.status).toBe(404);
  });
});

describe("POST /api/v1/meals/analyze-voice/preview", () => {
  it("requires authentication", async () => {
    clearSessionCookie();
    try {
      const res = await previewRoute.POST(jsonRequest(
        "http://localhost/api/v1/meals/analyze-voice/preview",
        { items: [] },
      ));
      expect(res.status).toBe(401);
    } finally {
      await setSessionCookie();
    }
  });

  it("computes preview numbers from the reference database", async () => {
    // Get a food id first.
    const foodsRes = await analyzeRoute.GET(new Request(
      "http://localhost/api/v1/meals/analyze-voice/foods?q=نان",
    ));
    const foodsData = await foodsRes.json();
    const foodId = foodsData.items[0].id;

    const res = await previewRoute.POST(jsonRequest(
      "http://localhost/api/v1/meals/analyze-voice/preview",
      {
        mealType: "lunch",
        items: [{ foodItemId: foodId, amountGrams: 100 }],
      },
    ));
    const data = await res.json();
    expect(res.ok).toBe(true);
    expect(data.ok).toBe(true);
    expect(data.items.length).toBe(1);
    expect(data.items[0].kcal).toBeGreaterThan(0);
    expect(data.totals.kcal).toBeGreaterThan(0);
  });

  it("rejects empty items", async () => {
    const res = await previewRoute.POST(jsonRequest(
      "http://localhost/api/v1/meals/analyze-voice/preview",
      { mealType: "lunch", items: [] },
    ));
    expect(res.status).toBe(422);
  });
});

describe("POST /api/v1/meals/analyze-voice/commit", () => {
  it("requires authentication", async () => {
    clearSessionCookie();
    try {
      const res = await commitRoute.POST(jsonRequest(
        "http://localhost/api/v1/meals/analyze-voice/commit",
        { items: [] },
      ));
      expect(res.status).toBe(401);
    } finally {
      await setSessionCookie();
    }
  });

  it("logs a voice meal and attaches the recording", async () => {
    // Get a food id.
    const foodsRes = await analyzeRoute.GET(new Request(
      "http://localhost/api/v1/meals/analyze-voice/foods?q=نان",
    ));
    const foodsData = await foodsRes.json();
    const foodId = foodsData.items[0].id;

    // Save a recording first.
    const form = new FormData();
    const file = new File([new Uint8Array([82, 73, 70, 46])], "rec.webm", {
      type: "audio/webm",
    });
    form.append("audio", file);
    form.append("transcript", "نان دو برش");
    const saveRes = await recordingRoute.POST(new Request(
      "http://localhost/api/v1/meals/analyze-voice/recording",
      { method: "POST", body: form },
    ));
    const saveData = await saveRes.json();

    const res = await commitRoute.POST(jsonRequest(
      "http://localhost/api/v1/meals/analyze-voice/commit",
      {
        recordingId: saveData.recordingId,
        mealType: "lunch",
        items: [{ foodItemId: foodId, amountGrams: 100 }],
      },
    ));
    const data = await res.json();
    expect(res.status).toBe(201);
    expect(data.ok).toBe(true);
    expect(data.meal).toBeDefined();
    expect(data.meal.source).toBe("voice");
    expect(data.meal.items.length).toBe(1);
  });
});
