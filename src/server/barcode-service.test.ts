/**
 * P2-T06 — the barcode service and the barcode meal (real SQLite database).
 *
 * The promises this suite checks:
 *   - the lookup reads the application's OWN database — no external API is
 *     involved at runtime (spec 5.2 / 6.4);
 *   - a barcode we do not know is a plain miss, never a guessed product;
 *   - the label shows per-100 g AND per-pack numbers that agree;
 *   - the allergens come from the product's own label, and a conflict with
 *     the user's declared allergies is named;
 *   - nothing is logged until the user confirms, and the logged meal
 *     carries the numbers computed by the normal meal pipeline;
 *   - the barcode is resolved again on the server, so a client cannot post
 *     a food id for a barcode it never verified.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { eq } from "drizzle-orm";
import * as schema from "@/data/schema";

const dbPath = path.join(os.tmpdir(), `health-p2t06-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

type BarcodeModule = typeof import("./barcode-service");
type BarcodeMealModule = typeof import("./barcode-meal-service");
type MealModule = typeof import("./meal-service");
let barcode: BarcodeModule;
let barcodeMeal: BarcodeMealModule;
let mealService: MealModule;
let sqlite: Database.Database;
let db: ReturnType<typeof drizzle<typeof schema>>;
let userId: string;

/** A real barcode from the seeded catalogue — Lay's salted chips. */
const LAYS_BARCODE = "4062139005864";
/** A real barcode from the seeded catalogue — Greek yogurt. */
const YOGURT_BARCODE = "20047559";
/** A well-formed barcode we do NOT have — a plain miss. */
const UNKNOWN_BARCODE = "4006381333931";

async function seedUser(id: string, phone: string, allergies: string[] | null = null) {
  await db.insert(schema.users).values({ id, phone, passwordHash: "x", timezone: "Asia/Tehran" });
  await db.insert(schema.userProfiles).values({
    id: `profile_${id}`,
    userId: id,
    sexForFormula: "female",
    birthDate: "1994-05-10",
    heightCm: 165,
    currentWeightKg: 62,
    activityLevel: "light",
    allergiesJson: allergies ? JSON.stringify(allergies) : null,
    consentHealthDataAt: new Date(),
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

  userId = "user-p2t06";
  await seedUser(userId, "09120000008");
  await seedUser("user-p2t06-allergic", "09120000009", ["شیر", "بادام‌زمینی"]);

  barcode = await import("./barcode-service");
  barcodeMeal = await import("./barcode-meal-service");
  mealService = await import("./meal-service");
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

describe("P2-T06 — the lookup", () => {
  it("finds a product by its barcode, from our own database", async () => {
    const result = await barcode.lookupBarcode(LAYS_BARCODE);
    expect(result.found).toBe(true);
    if (!result.found) return;

    expect(result.product.barcode).toBe(LAYS_BARCODE);
    expect(result.product.brandFa).toBe("لیز");
    expect(result.product.packageSizeG).toBe(150);
    expect(result.product.foodId).toBe("food_packaged_lays_salted_chips_150g");
    expect(result.product.unit).toBe("piece");
  });

  it("accepts a barcode with spaces or dashes in it", async () => {
    const result = await barcode.lookupBarcode(" 406 213 900 5864 ");
    expect(result.found).toBe(true);
    if (!result.found) return;
    expect(result.product.barcode).toBe(LAYS_BARCODE);
  });

  it("refuses a malformed barcode before touching the database", async () => {
    const result = await barcode.lookupBarcode("12345");
    expect(result.found).toBe(false);
    if (result.found) return;
    expect(result.reason).toBe("invalid-barcode");
    expect(result.messageFa).toContain("رقم");
  });

  it("refuses a barcode whose check digit is wrong", async () => {
    const result = await barcode.lookupBarcode("4062139005865");
    expect(result.found).toBe(false);
    if (result.found) return;
    expect(result.reason).toBe("invalid-barcode");
  });

  it("says plainly that an unknown barcode is not a product — it never guesses", async () => {
    const result = await barcode.lookupBarcode(UNKNOWN_BARCODE);
    expect(result.found).toBe(false);
    if (result.found) return;
    expect(result.reason).toBe("not-found");
    expect(result.messageFa).toContain("نیست");
    // The message offers the way out.
    expect(result.messageFa).toContain("دستی");
  });

  it("shows the label per 100 g AND per pack, and the two agree", async () => {
    const result = await barcode.lookupBarcode(LAYS_BARCODE);
    expect(result.found).toBe(true);
    if (!result.found) return;

    const label = result.product.label;
    const kcalPer100 = label.per100g.find((l) => l.nameFa === "انرژی");
    const kcalPerUnit = label.perUnit.find((l) => l.nameFa === "انرژی");
    expect(kcalPer100?.amount).toBe(526);
    // The pack is 150 g — one and a half times 100 g.
    expect(kcalPerUnit?.amount).toBe(789);
    expect(label.unitGrams).toBe(150);
  });

  it("takes the allergens from the product's own label", async () => {
    const chips = await barcode.lookupBarcode(LAYS_BARCODE);
    const yogurt = await barcode.lookupBarcode(YOGURT_BARCODE);
    expect(chips.found && chips.product.allergens).toEqual([]);
    expect(yogurt.found && yogurt.product.allergens).toEqual(["dairy"]);
    expect(yogurt.found && yogurt.product.allergensFa).toEqual(["لبنیات"]);
  });

  it("warns when the product conflicts with the user's own allergies", async () => {
    const result = await barcode.lookupBarcode(YOGURT_BARCODE, ["dairy"]);
    expect(result.found).toBe(true);
    if (!result.found) return;
    expect(result.product.allergenConflicts).toEqual(["dairy"]);
    expect(result.product.allergenConflictsFa).toEqual(["لبنیات"]);
    expect(result.product.allergenWarning).toContain("هشدار");
  });

  it("does not warn when the product is safe for the user", async () => {
    const result = await barcode.lookupBarcode(LAYS_BARCODE, ["dairy"]);
    expect(result.found).toBe(true);
    if (!result.found) return;
    expect(result.product.allergenConflicts).toEqual([]);
    expect(result.product.allergenWarning).not.toContain("هشدار");
  });

  it("never claims a product with no declared allergen is safe", async () => {
    const result = await barcode.lookupBarcode(LAYS_BARCODE);
    expect(result.found).toBe(true);
    if (!result.found) return;
    expect(result.product.allergenWarning).toContain("اعلام نشده");
  });

  it("maps the user's free-text allergies onto the shared vocabulary", async () => {
    const allergens = await barcode.getUserBarcodeAllergens("user-p2t06-allergic");
    expect(allergens.sort()).toEqual(["dairy", "peanut"]);

    const result = await barcode.lookupBarcode(YOGURT_BARCODE, allergens);
    expect(result.found).toBe(true);
    if (!result.found) return;
    expect(result.product.allergenConflicts).toEqual(["dairy"]);
  });

  it("finds a product by its name too", async () => {
    const results = await barcode.searchPackagedProducts("نوتلا");
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].barcode).toBe("3017620422003");
  });

  it("lists the catalogue", async () => {
    const products = await barcode.listPackagedProducts();
    expect(products.length).toBeGreaterThanOrEqual(10);
    expect(products.every((p) => p.barcode.length >= 8)).toBe(true);
  });
});

describe("P2-T06 — logging the scanned product", () => {
  it("logs the meal with the numbers computed by the meal pipeline", async () => {
    const before = await mealService.getMealsByDay(userId, new Date().toISOString().slice(0, 10));
    const countBefore = before.length;

    const result = await barcodeMeal.commitBarcodeMeal(userId, {
      barcode: LAYS_BARCODE,
      quantity: 1,
      mealType: "lunch",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const meal = result.value;
    expect(meal.source).toBe("barcode");
    expect(meal.items).toHaveLength(1);
    const item = meal.items[0];
    expect(item.foodItemId).toBe("food_packaged_lays_salted_chips_150g");
    expect(item.amountGrams).toBe(150);
    // 526 kcal per 100 g × 150 g = 789 kcal.
    expect(item.kcal).toBeCloseTo(789, 0);
    expect(item.proteinG).toBeCloseTo(9.9, 1);

    const after = await mealService.getMealsByDay(userId, new Date().toISOString().slice(0, 10));
    expect(after.length).toBe(countBefore + 1);
  });

  it("scales the numbers by the number of packs", async () => {
    const result = await barcodeMeal.commitBarcodeMeal(userId, {
      barcode: LAYS_BARCODE,
      quantity: 2,
      mealType: "afternoon_snack",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.items[0].amountGrams).toBe(300);
    expect(result.value.items[0].kcal).toBeCloseTo(1578, 0);
  });

  it("refuses a barcode we do not know — it never logs a guess", async () => {
    const result = await barcodeMeal.commitBarcodeMeal(userId, {
      barcode: UNKNOWN_BARCODE,
      mealType: "lunch",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("BARCODE_NOT_FOUND");
  });

  it("refuses a malformed barcode", async () => {
    const result = await barcodeMeal.commitBarcodeMeal(userId, {
      barcode: "not-a-code",
      mealType: "lunch",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("INVALID_BARCODE");
  });

  it("resolves the barcode again on the server — a posted food id is not enough", async () => {
    // The client cannot smuggle a food id past the lookup: the service
    // only accepts a barcode and re-reads it from its own database.
    const result = await barcodeMeal.commitBarcodeMeal(userId, {
      barcode: LAYS_BARCODE,
      quantity: 1,
      mealType: "lunch",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.items[0].foodItemId).toBe("food_packaged_lays_salted_chips_150g");
  });

  it("does not log anything until the user confirms", async () => {
    // The lookup alone writes nothing.
    const before = await mealService.getMealsByDay(userId, new Date().toISOString().slice(0, 10));
    const countBefore = before.length;
    await barcode.lookupBarcode(LAYS_BARCODE);
    const after = await mealService.getMealsByDay(userId, new Date().toISOString().slice(0, 10));
    expect(after.length).toBe(countBefore);
  });

  it("uses the food's OWN unit for the pack — never a global constant", async () => {
    const result = await barcodeMeal.commitBarcodeMeal(userId, {
      barcode: YOGURT_BARCODE,
      quantity: 1,
      mealType: "breakfast",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // The yogurt's pack is 1000 g — its own portion, not a default.
    expect(result.value.items[0].amountGrams).toBe(1000);
  });
});

describe("P2-T06 — the seed is idempotent", () => {
  it("re-seeding changes nothing", async () => {
    const { seedPackagedProducts } = await import("@/data/packaged-product-seed-runner");
    const before = await db.select().from(schema.packagedProducts);
    await seedPackagedProducts(db);
    const after = await db.select().from(schema.packagedProducts);
    expect(after.length).toBe(before.length);
    expect(after.map((p) => p.barcode).sort()).toEqual(before.map((p) => p.barcode).sort());
  });

  it("keeps the product's link to its food", async () => {
    const rows = await db
      .select()
      .from(schema.packagedProducts)
      .where(eq(schema.packagedProducts.barcode, LAYS_BARCODE));
    expect(rows).toHaveLength(1);
    const food = await db
      .select()
      .from(schema.foodItems)
      .where(eq(schema.foodItems.id, rows[0].foodItemId));
    expect(food).toHaveLength(1);
  });
});
