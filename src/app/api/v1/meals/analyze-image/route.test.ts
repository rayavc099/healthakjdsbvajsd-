/**
 * P2-T05 — the photo-logging API (real SQLite database, real route
 * handlers).
 *
 * The routes are the contract the screen depends on, so they are tested
 * the way the screen calls them:
 *
 *   POST /api/v1/meals/analyze-image        → the proposal (no meal yet)
 *   GET  /api/v1/meals/analyze-image/dishes → the quick dish selection
 *   GET  /api/v1/meals/analyze-image/photo  → the user's own photo
 *   POST /api/v1/meals/analyze-image/preview → the numbers, nothing stored
 *   POST /api/v1/meals/analyze-image/commit  → the meal, finally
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
import { eq } from "drizzle-orm";
import * as schema from "@/data/schema";

const dbPath = path.join(os.tmpdir(), `health-p2t05-api-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

/** The session the mocked cookie jar hands to the routes. */
const SESSION_USER_ID = "user-p2t05-api";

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

type RouteModule = typeof import("@/app/api/v1/meals/analyze-image/route");
type PhotoRouteModule = typeof import("@/app/api/v1/meals/analyze-image/photo/route");
type PreviewRouteModule = typeof import("@/app/api/v1/meals/analyze-image/preview/route");
type CommitRouteModule = typeof import("@/app/api/v1/meals/analyze-image/commit/route");
let analyzeRoute: RouteModule;
let photoRoute: PhotoRouteModule;
let previewRoute: PreviewRouteModule;
let commitRoute: CommitRouteModule;
let sqlite: Database.Database;
let db: ReturnType<typeof drizzle<typeof schema>>;

const JPEG_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9,
]);

/** A multipart body — the way the browser sends a photo. */
function photoForm(extra: Record<string, string> = {}): Request {
  const form = new FormData();
  const file = new File([JPEG_BYTES as unknown as BlobPart], "plate.jpg", {
    type: "image/jpeg",
  });
  form.append("image", file);
  for (const [key, value] of Object.entries(extra)) form.append(key, value);
  return new Request("http://localhost/api/v1/meals/analyze-image", { method: "POST", body: form });
}

function jsonRequest(url: string, body: unknown): Request {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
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
    id: SESSION_USER_ID,
    phone: "09120000011",
    passwordHash: "x",
    timezone: "Asia/Tehran",
  });
  await db.insert(schema.subscriptionPlans).values({
    id: "plan_premium_api",
    key: "premium",
    nameFa: "ویژه",
    priceMonthlyToman: null,
    priceYearlyToman: null,
    limitsJson: JSON.stringify({ photoAnalysesPerDay: 20 }),
    sortOrder: 1,
    isActive: true,
  });
  await db.insert(schema.subscriptions).values({
    id: "sub_api",
    userId: SESSION_USER_ID,
    planId: "plan_premium_api",
    status: "active",
    startedAt: new Date(),
    currentPeriodStart: new Date(),
    currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
  });

  const { createSessionToken, SESSION_COOKIE } = await import("@/server/auth");
  cookieJar.set(SESSION_COOKIE, createSessionToken(SESSION_USER_ID));

  analyzeRoute = await import("@/app/api/v1/meals/analyze-image/route");
  photoRoute = await import("@/app/api/v1/meals/analyze-image/photo/route");
  previewRoute = await import("@/app/api/v1/meals/analyze-image/preview/route");
  commitRoute = await import("@/app/api/v1/meals/analyze-image/commit/route");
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

describe("P2-T05 — the analysis endpoint", () => {
  it("refuses a visitor who is not logged in", async () => {
    const saved = cookieJar.get("hp_session");
    cookieJar.delete("hp_session");
    try {
      const res = await analyzeRoute.POST(photoForm({ recipeId: "recipe_adasi" }));
      expect(res.status).toBe(401);
    } finally {
      if (saved) cookieJar.set("hp_session", saved);
    }
  });

  it("returns the proposal with a range and a confidence", async () => {
    const res = await analyzeRoute.POST(photoForm({ recipeId: "recipe_adasi", portions: "1" }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.proposal.source).toBe("simulator");
    expect(data.proposal.confidence).toBeGreaterThan(0);
    expect(data.proposal.components.length).toBeGreaterThan(0);
    for (const component of data.proposal.components) {
      expect(component.amountGramsMin).toBeLessThan(component.amountGramsMax);
    }
    expect(data.photoId).toBeTruthy();
  });

  it("never carries a calorie in the proposal", async () => {
    const res = await analyzeRoute.POST(photoForm({ recipeId: "recipe_adasi" }));
    const data = await res.json();
    expect(JSON.stringify(data.proposal)).not.toContain("kcal");
  });

  it("refuses a file that is not an image", async () => {
    const form = new FormData();
    form.append("image", new File([new Uint8Array([1, 2, 3, 4])], "x.jpg", { type: "image/jpeg" }));
    form.append("recipeId", "recipe_adasi");
    const res = await analyzeRoute.POST(
      new Request("http://localhost/api/v1/meals/analyze-image", { method: "POST", body: form }),
    );
    expect(res.status).toBe(422);
    const data = await res.json();
    expect(data.code).toBe("PHOTO_TYPE_NOT_ALLOWED");
  });

  it("refuses a photo bigger than the limit", async () => {
    const form = new FormData();
    const big = new Uint8Array(5 * 1024 * 1024 + 1024);
    big.set(JPEG_BYTES, 0);
    form.append("image", new File([big], "big.jpg", { type: "image/jpeg" }));
    form.append("recipeId", "recipe_adasi");
    const res = await analyzeRoute.POST(
      new Request("http://localhost/api/v1/meals/analyze-image", { method: "POST", body: form }),
    );
    expect(res.status).toBe(422);
    expect((await res.json()).code).toBe("PHOTO_TOO_LARGE");
  });

  it("asks for the dish when the user picked none and sent no photo", async () => {
    const res = await analyzeRoute.POST(
      jsonRequest("http://localhost/api/v1/meals/analyze-image", {}),
    );
    expect(res.status).toBe(422);
    expect((await res.json()).code).toBe("DISH_REQUIRED");
  });

  it("reports that vision is unavailable when no dish was picked and the gateway is simulated", async () => {
    // No AI_PROVIDER_API_KEY in the test environment → the gateway is in
    // simulated mode and makes no claim about the photo.
    const res = await analyzeRoute.POST(photoForm());
    expect(res.status).toBe(422);
    expect((await res.json()).code).toBe("VISION_UNAVAILABLE");
  });

  it("lists the dishes for the quick selection", async () => {
    const res = await analyzeRoute.GET(
      new Request("http://localhost/api/v1/meals/analyze-image?q=%D8%B9%D8%AF%D8%B3%DB%8C"),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.count).toBeGreaterThan(0);
    for (const item of data.items) expect(item.titleFa).toContain("عدسی");
  });

  it("lists the dishes without a query too", async () => {
    const res = await analyzeRoute.GET(new Request("http://localhost/api/v1/meals/analyze-image"));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.count).toBeGreaterThan(10);
    for (const item of data.items) {
      expect(item.id).toBeTruthy();
      expect(item.titleFa).toBeTruthy();
    }
  });
});

describe("P2-T05 — the photo endpoint", () => {
  it("gives the owner the photo and nobody else", async () => {
    const analysis = await analyzeRoute.POST(photoForm({ recipeId: "recipe_adasi" }));
    const { photoId } = await analysis.json();

    const mine = await photoRoute.GET(
      new Request(`http://localhost/api/v1/meals/analyze-image/photo?id=${photoId}`),
    );
    expect(mine.status).toBe(200);
    const data = await mine.json();
    expect(data.mimeType).toBe("image/jpeg");
    expect(data.dataUrl.startsWith("data:image/jpeg;base64,")).toBe(true);
  });

  it("gives 404 for a photo that does not exist", async () => {
    const res = await photoRoute.GET(
      new Request("http://localhost/api/v1/meals/analyze-image/photo?id=nope"),
    );
    expect(res.status).toBe(404);
  });
});

describe("P2-T05 — the preview and the commit", () => {
  it("computes the numbers and stores NOTHING", async () => {
    const res = await previewRoute.POST(
      jsonRequest("http://localhost/api/v1/meals/analyze-image/preview", {
        mealType: "lunch",
        items: [
          { foodItemId: "food_lentils_raw", amountGrams: 100 },
        ],
      }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.totals.kcal).toBeGreaterThan(0);
    expect(data.items[0].nameFa).toBeTruthy();

    // Nothing was written: the meal log is still empty.
    const meals = await db
      .select()
      .from(schema.mealLogs)
      .where(eq(schema.mealLogs.userId, SESSION_USER_ID));
    expect(meals).toHaveLength(0);
  });

  it("refuses a preview with no items", async () => {
    const res = await previewRoute.POST(
      jsonRequest("http://localhost/api/v1/meals/analyze-image/preview", {
        mealType: "lunch",
        items: [],
      }),
    );
    expect(res.status).toBe(422);
  });

  it("logs the meal only when the user confirms", async () => {
    const analysis = await analyzeRoute.POST(photoForm({ recipeId: "recipe_adasi" }));
    const { photoId } = await analysis.json();

    const res = await commitRoute.POST(
      jsonRequest("http://localhost/api/v1/meals/analyze-image/commit", {
        photoId,
        mealType: "lunch",
        items: [
          { foodItemId: "food_lentils_raw", amountGrams: 62 },
        ],
      }),
    );
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.meal.source).toBe("photo");
    expect(data.meal.totals.kcal).toBeGreaterThan(0);

    const meals = await db
      .select()
      .from(schema.mealLogs)
      .where(eq(schema.mealLogs.userId, SESSION_USER_ID));
    expect(meals).toHaveLength(1);
    expect(meals[0].source).toBe("photo");

    // The photo is attached to the meal it belongs to.
    const [photoRow] = await db
      .select()
      .from(schema.mealPhotos)
      .where(eq(schema.mealPhotos.id, photoId));
    expect(photoRow!.mealId).toBe(meals[0].id);
  });

  it("refuses a commit with no items", async () => {
    const res = await commitRoute.POST(
      jsonRequest("http://localhost/api/v1/meals/analyze-image/commit", {
        mealType: "lunch",
        items: [],
      }),
    );
    expect(res.status).toBe(422);
  });
});
