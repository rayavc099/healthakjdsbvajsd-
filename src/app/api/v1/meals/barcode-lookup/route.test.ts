/**
 * P2-T06 — the barcode API (real SQLite database, real route handlers).
 *
 * The routes are the contract the screen depends on, so they are tested
 * the way the screen calls them:
 *
 *   POST /api/v1/meals/barcode-lookup         → the product's label
 *   GET  /api/v1/meals/barcode-lookup/search  → the catalogue by name
 *   POST /api/v1/meals/barcode-lookup/commit  → the meal, finally
 *
 * The safety promises are checked here too: an unauthenticated call is
 * refused, a malformed barcode is a 422 (not a lookup), an unknown barcode
 * is a 404 (not a guess), and the lookup writes nothing.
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

const dbPath = path.join(os.tmpdir(), `health-p2t06-api-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

/** The session the mocked cookie jar hands to the routes. */
const SESSION_USER_ID = "user-p2t06-api";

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

type LookupRouteModule = typeof import("@/app/api/v1/meals/barcode-lookup/route");
type SearchRouteModule = typeof import("@/app/api/v1/meals/barcode-lookup/search/route");
type CommitRouteModule = typeof import("@/app/api/v1/meals/barcode-lookup/commit/route");
let lookupRoute: LookupRouteModule;
let searchRoute: SearchRouteModule;
let commitRoute: CommitRouteModule;
let sqlite: Database.Database;
let db: ReturnType<typeof drizzle<typeof schema>>;

/** A real barcode from the seeded catalogue. */
const LAYS_BARCODE = "4062139005864";
/** A well-formed barcode we do NOT have. */
const UNKNOWN_BARCODE = "4006381333931";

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
  const { seedPackagedProducts } = await import("@/data/packaged-product-seed-runner");
  await seedPackagedProducts(db);

  await db.insert(schema.users).values({
    id: SESSION_USER_ID,
    phone: "09120000012",
    passwordHash: "x",
    timezone: "Asia/Tehran",
  });
  await db.insert(schema.userProfiles).values({
    id: `profile_${SESSION_USER_ID}`,
    userId: SESSION_USER_ID,
    sexForFormula: "female",
    birthDate: "1994-05-10",
    heightCm: 165,
    currentWeightKg: 62,
    activityLevel: "light",
    allergiesJson: JSON.stringify(["شیر"]),
    consentHealthDataAt: new Date(),
  });

  const { createSessionToken, SESSION_COOKIE } = await import("@/server/auth");
  cookieJar.set(SESSION_COOKIE, createSessionToken(SESSION_USER_ID));

  lookupRoute = await import("@/app/api/v1/meals/barcode-lookup/route");
  searchRoute = await import("@/app/api/v1/meals/barcode-lookup/search/route");
  commitRoute = await import("@/app/api/v1/meals/barcode-lookup/commit/route");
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

describe("P2-T06 — the lookup endpoint", () => {
  it("refuses a visitor who is not logged in", async () => {
    const saved = cookieJar.get("hp_session");
    cookieJar.delete("hp_session");
    try {
      const res = await lookupRoute.POST(
        jsonRequest("http://localhost/api/v1/meals/barcode-lookup", { barcode: LAYS_BARCODE }),
      );
      expect(res.status).toBe(401);
    } finally {
      if (saved) cookieJar.set("hp_session", saved);
    }
  });

  it("returns the product's label for a barcode we know", async () => {
    const res = await lookupRoute.POST(
      jsonRequest("http://localhost/api/v1/meals/barcode-lookup", { barcode: LAYS_BARCODE }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.product.barcode).toBe(LAYS_BARCODE);
    expect(data.product.label.per100g.length).toBeGreaterThan(0);
    expect(data.product.label.perUnit.length).toBe(data.product.label.per100g.length);
    expect(data.product.allergenWarning).toBeTruthy();
  });

  it("refuses a malformed barcode with a 422, not a lookup", async () => {
    const res = await lookupRoute.POST(
      jsonRequest("http://localhost/api/v1/meals/barcode-lookup", { barcode: "123" }),
    );
    expect(res.status).toBe(422);
    const data = await res.json();
    expect(data.code).toBe("INVALID_BARCODE");
    expect(data.messageFa).toBeTruthy();
  });

  it("refuses an empty barcode", async () => {
    const res = await lookupRoute.POST(
      jsonRequest("http://localhost/api/v1/meals/barcode-lookup", { barcode: "" }),
    );
    expect(res.status).toBe(422);
    expect((await res.json()).code).toBe("VALIDATION_ERROR");
  });

  it("answers a barcode we do not know with a 404 — never a guess", async () => {
    const res = await lookupRoute.POST(
      jsonRequest("http://localhost/api/v1/meals/barcode-lookup", { barcode: UNKNOWN_BARCODE }),
    );
    expect(res.status).toBe(404);
    const data = await res.json();
    expect(data.code).toBe("BARCODE_NOT_FOUND");
    expect(data.details.reason).toBe("not-found");
    expect(data.messageFa).toContain("دستی");
  });

  it("warns about the user's own allergies in the answer", async () => {
    const res = await lookupRoute.POST(
      jsonRequest("http://localhost/api/v1/meals/barcode-lookup", { barcode: "20047559" }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    // The seeded user is allergic to milk; the yogurt declares dairy.
    expect(data.product.allergenConflicts).toEqual(["dairy"]);
    expect(data.product.allergenWarning).toContain("هشدار");
  });

  it("writes nothing — the lookup only SHOWS the label", async () => {
    const meals = await db
      .select()
      .from(schema.mealLogs)
      .where(eq(schema.mealLogs.userId, SESSION_USER_ID));
    expect(meals).toHaveLength(0);
  });
});

describe("P2-T06 — the search endpoint", () => {
  it("finds a product by its name", async () => {
    const res = await searchRoute.GET(
      new Request("http://localhost/api/v1/meals/barcode-lookup/search?q=%D9%86%D9%88%D8%AA%D9%84%D8%A7"),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.count).toBeGreaterThan(0);
    expect(data.items[0].barcode).toBe("3017620422003");
  });

  it("answers an empty query with an empty list", async () => {
    const res = await searchRoute.GET(
      new Request("http://localhost/api/v1/meals/barcode-lookup/search?q="),
    );
    expect(res.status).toBe(200);
    expect((await res.json()).count).toBe(0);
  });

  it("refuses a visitor who is not logged in", async () => {
    const saved = cookieJar.get("hp_session");
    cookieJar.delete("hp_session");
    try {
      const res = await searchRoute.GET(
        new Request("http://localhost/api/v1/meals/barcode-lookup/search?q=%D9%86%D9%88%D8%AA%D9%84%D8%A7"),
      );
      expect(res.status).toBe(401);
    } finally {
      if (saved) cookieJar.set("hp_session", saved);
    }
  });
});

describe("P2-T06 — the commit endpoint", () => {
  it("logs the meal when the user confirms", async () => {
    const res = await commitRoute.POST(
      jsonRequest("http://localhost/api/v1/meals/barcode-lookup/commit", {
        barcode: LAYS_BARCODE,
        quantity: 1,
        mealType: "lunch",
      }),
    );
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.meal.source).toBe("barcode");
    expect(data.meal.totals.kcal).toBeGreaterThan(0);

    const meals = await db
      .select()
      .from(schema.mealLogs)
      .where(eq(schema.mealLogs.userId, SESSION_USER_ID));
    expect(meals).toHaveLength(1);
    expect(meals[0].source).toBe("barcode");
  });

  it("refuses a barcode we do not know", async () => {
    const res = await commitRoute.POST(
      jsonRequest("http://localhost/api/v1/meals/barcode-lookup/commit", {
        barcode: UNKNOWN_BARCODE,
        mealType: "lunch",
      }),
    );
    expect(res.status).toBe(404);
    expect((await res.json()).code).toBe("BARCODE_NOT_FOUND");
  });

  it("refuses a malformed barcode", async () => {
    const res = await commitRoute.POST(
      jsonRequest("http://localhost/api/v1/meals/barcode-lookup/commit", {
        barcode: "abc",
        mealType: "lunch",
      }),
    );
    expect(res.status).toBe(422);
    expect((await res.json()).code).toBe("INVALID_BARCODE");
  });

  it("refuses a visitor who is not logged in", async () => {
    const saved = cookieJar.get("hp_session");
    cookieJar.delete("hp_session");
    try {
      const res = await commitRoute.POST(
        jsonRequest("http://localhost/api/v1/meals/barcode-lookup/commit", {
          barcode: LAYS_BARCODE,
          mealType: "lunch",
        }),
      );
      expect(res.status).toBe(401);
    } finally {
      if (saved) cookieJar.set("hp_session", saved);
    }
  });
});
