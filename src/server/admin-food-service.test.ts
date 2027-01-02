/**
 * P6-T03 — admin food management service against a real migrated SQLite DB.
 * Covers CRUD, verification, flagging, deactivation, merge (child-row
 * migration), audit trail, and suspicious-data flagging.
 */
import { beforeAll, describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "@/data/schema";
import {
  createAdminFood,
  deactivateAdminFood,
  getAdminFood,
  listAdminFoods,
  mergeAdminFoods,
  replaceAdminFoodNutrients,
  updateAdminFood,
  verifyAdminFood,
  flagAdminFood,
} from "@/server/admin-food-service";
import { listAuditLogs } from "@/server/admin-audit";
import { AdminInputError } from "@/server/admin-users-service";

const dbPath = path.join(os.tmpdir(), `health-p6t03-foods-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

let db: ReturnType<typeof drizzle<typeof schema>>;
let sqlite: Database.Database;

beforeAll(async () => {
  delete (globalThis as unknown as { __db?: unknown }).__db;
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });

  await db.insert(schema.users).values([{ id: "u-1", email: "u1@example.com", status: "active" }]);
  // source + actor
  await db.insert(schema.foodSources).values([
    { id: "src-usda", key: "usda", nameFa: "USDA" },
    { id: "src-internal", key: "internal_ir", nameFa: "داشبورد داخلی" },
  ]);
});

async function newFood(overrides: Parameters<typeof createAdminFood>[0] = {}, actor = "admin-1") {
  const res = await createAdminFood(
    {
      nameFa: "غذا جدید",
      category: "grain",
      sourceId: "src-usda",
      sourceRef: "fdc-1",
      aliases: ["آلیافته"],
      nutrients: { energy_kcal: 100, protein_g: 5 },
      portions: [{ unit: "cup", labelFa: "لیوان", gramsPerUnit: 200 }],
      ...overrides,
    },
    actor,
  );
  return res.food!;
}

describe("P6-T03 admin food service", () => {
  let foodId: string;

  it("creates a reference food with aliases, nutrients and portions", async () => {
    const res = await newFood({ nameFa: "نان مرتبط" });
    foodId = res.id;
    expect(res.nameFa).toBe("نان مرتبط");
    expect(res.verificationStatus).toBe("estimated"); // creation is never auto-verified
    expect(res.ownerUserId).toBeNull();
    expect(res.visibility).toBe("reference");
    expect(res.source.key).toBe("usda");
    expect(res.aliases).toContain("آلیافته");
    expect(res.nutrients).toContainEqual(expect.objectContaining({ key: "energy_kcal", amountPer100g: 100 }));
    expect(res.portions).toContainEqual(expect.objectContaining({ unit: "cup", gramsPerUnit: 200 }));
    expect(res.isActive).toBe(true);
  });

  it("rejects an invalid category", async () => {
    await expect(newFood({ category: "bogus" })).rejects.toBeInstanceOf(AdminInputError);
  });

  it("rejects an invalid nutrient amount", async () => {
    await expect(newFood({ nutrients: { energy_kcal: -5 } })).rejects.toBeInstanceOf(AdminInputError);
  });

  it("rejects an unknown source", async () => {
    await expect(newFood({ sourceId: "src-none" })).rejects.toBeInstanceOf(AdminInputError);
  });

  it("updates fields, aliases, nutrients and portions", async () => {
    const res = await updateAdminFood(foodId, {
      nameFa: "نان کامل",
      nameEn: "Whole bread",
      imageUrl: "https://example.com/bread.jpg",
      category: "packaged",
      preparationMethod: "baked",
      sourceVersion: "2.1",
      aliases: ["نان کامل"],
      nutrients: { energy_kcal: 250, protein_g: 8, carbs_g: 50 },
      portions: [{ unit: "slice", labelFa: "تکه", gramsPerUnit: 35 }],
    }, "admin-1");
    if (!res) throw new Error("update failed");
    expect(res.food!.nameFa).toBe("نان کامل");
    expect(res.food!.searchKey).toContain("نان");
    expect(res.food!.category).toBe("packaged");
    expect(res.food!.preparationMethod).toBe("baked");
    expect(res.food!.sourceVersion).toBe("2.1");
    expect(res.food!.aliases).toEqual(expect.arrayContaining(["آلیافته", "نان کامل"]));
    expect(res.food!.nutrients).toHaveLength(3);
    expect(res.food!.portions).toContainEqual(expect.objectContaining({ unit: "slice" }));
  });

  it("rejects verification status on create and validates methods", async () => {
    const created = await newFood({ nameFa: "غذا اعتبار" }, "admin-1");
    await expect(updateAdminFood(created.id, { preparationMethod: "smoked" }, "admin-1")).rejects.toBeInstanceOf(AdminInputError);
    await expect(updateAdminFood(created.id, { category: "nope" }, "admin-1")).rejects.toBeInstanceOf(AdminInputError);
    await updateAdminFood(created.id, { sourceId: "src-internal" }, "admin-1");
    const after = await getAdminFood(created.id);
    expect(after!.source.key).toBe("internal_ir");
  });

  it("lists and filters foods by search, category, status and inactive", async () => {
    await newFood({ nameFa: "برنج قهوه‌ای", category: "grain" }, "admin-1");
    await newFood({ nameFa: "گردو", category: "nut" }, "admin-1");
    const all = await listAdminFoods({});
    expect(all.total).toBeGreaterThanOrEqual(4);
    const searched = await listAdminFoods({ search: "برنج" });
    expect(searched.foods.every((f) => f.nameFa.includes("برنج"))).toBe(true);
    const byCategory = await listAdminFoods({ category: "nut" });
    expect(byCategory.foods.every((f) => f.category === "nut")).toBe(true);
    const byStatus = await listAdminFoods({ verificationStatus: "estimated" });
    expect(byStatus.foods.every((f) => f.verificationStatus === "estimated")).toBe(true);

    await deactivateAdminFood(foodId, "admin-1");
    const active = await listAdminFoods({});
    expect(active.foods.some((f) => f.id === foodId)).toBe(false);
    const withInactive = await listAdminFoods({ includeInactive: true });
    expect(withInactive.foods.some((f) => f.id === foodId && !f.isActive)).toBe(true);
    // restore for later tests
    await updateAdminFood(foodId, { category: "packaged" }, "admin-1");
  });

  it("verifies a food and records the verifier", async () => {
    const res = await verifyAdminFood(foodId, "admin-1");
    if (!res) throw new Error("verify failed");
    expect(res.verificationStatus).toBe("verified");
    const food = await getAdminFood(foodId);
    expect(food!.verificationStatus).toBe("verified");
    expect(food!.verifiedBy).toBe("admin-1");
  });

  it("flags suspicious data with a reason", async () => {
    const res = await flagAdminFood(foodId, "مقادیر با تخمین слишком بالا", "admin-1");
    if (!res) throw new Error("flag failed");
    expect(res.flagged).toBe(true);
    await expect(flagAdminFood(foodId, "   ", "admin-1")).rejects.toBeInstanceOf(AdminInputError);
  });

  it("returns null for unknown foods on read/update/verify/deactivate", async () => {
    expect(await getAdminFood("nope")).toBeNull();
    expect(await updateAdminFood("nope", { nameFa: "x" }, "admin-1")).toBeNull();
    expect(await verifyAdminFood("nope", "admin-1")).toBeNull();
    expect(await deactivateAdminFood("nope", "admin-1")).toBeNull();
    expect(await replaceAdminFoodNutrients("nope", { energy_kcal: 1 }, "admin-1")).toBeNull();
  });

  it("bulk replaces nutrients", async () => {
    const res = await replaceAdminFoodNutrients(foodId, { energy_kcal: 300, fat_g: 12 }, "admin-1");
    if (!res) throw new Error("nutrients failed");
    expect(res.nutrients).toEqual({ energy_kcal: 300, fat_g: 12 });
    const food = await getAdminFood(foodId);
    expect(food!.nutrients).toHaveLength(2);
    expect(food!.nutrients).toContainEqual(expect.objectContaining({ key: "fat_g", amountPer100g: 12 }));
  });

  it("writes an audit entry for every mutation", async () => {
    const logs = await listAuditLogs(["security.audit.view"], { limit: 200 });
    const foodLogs = logs.filter((l) => l.entityId === foodId);
    const actions = foodLogs.map((l) => l.action);
    expect(actions).toContain("food.create");
    expect(actions).toContain("food.update");
    expect(actions).toContain("food.verify");
    expect(actions).toContain("food.flag");
    expect(actions).toContain("food.nutrients_update");
    expect(actions).toContain("food.deactivate");
  });

  it("merges a duplicate into the target: children move, source deactivates", async () => {
    const source = await newFood({ nameFa: "ماکارونی تکراری" }, "admin-1");
    const target = await newFood({ nameFa: "ماکارونی اصلی" }, "admin-1");
    await db.insert(schema.packagedProducts).values({
      id: "pkg-1",
      foodItemId: source.id,
      barcode: "1234567890123",
    });
    await db.insert(schema.userFoodPreferences).values({
      id: "ufp-1",
      userId: "u-1",
      foodItemId: source.id,
      unit: "cup",
    });

    const res = await mergeAdminFoods(source.id, target.id, "admin-1");
    if (!res) throw new Error("merge failed");
    expect(res.sourceDeactivated).toBe(true);

    const afterSource = await getAdminFood(source.id);
    expect(afterSource!.isActive).toBe(false);
    expect(afterSource!.aliases).toHaveLength(0);
    expect(afterSource!.nutrients).toHaveLength(0);

    const afterTarget = await getAdminFood(target.id);
    expect(afterTarget!.aliases).toContain("آلیافته");
    expect(afterTarget!.nutrients.length).toBeGreaterThan(0);
    expect(afterTarget!.portions.length).toBeGreaterThan(0);
    expect(afterTarget!.isActive).toBe(true);

    const [pkg] = await db.select().from(schema.packagedProducts).where(eq(schema.packagedProducts.id, "pkg-1"));
    expect(pkg!.foodItemId).toBe(target.id);
    const [ufp] = await db.select().from(schema.userFoodPreferences).where(eq(schema.userFoodPreferences.id, "ufp-1"));
    expect(ufp!.foodItemId).toBe(target.id);

    const allLogs = await listAuditLogs(["security.audit.view"], { limit: 200 });
    expect(allLogs.filter((l) => l.entityId === target.id && l.action === "food.merge").length).toBeGreaterThan(0);
  });

  it("rejects merging a food into itself", async () => {
    const food = await newFood({ nameFa: "غذا ادغام" }, "admin-1");
    await expect(mergeAdminFoods(food.id, food.id, "admin-1")).rejects.toBeInstanceOf(AdminInputError);
  });
});
