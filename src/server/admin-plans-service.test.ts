/**
 * P7-T01 — admin subscription plan management against a real migrated
 * SQLite DB. Covers listing, creation with limits/price, updates
 * (limits/price/order/active), key uniqueness, validation, the delete
 * guard for plans with active subscriptions, and audit entries.
 */
import { beforeAll, describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "@/data/schema";
import { AdminInputError } from "@/server/admin-users-service";
import {
  createAdminPlan,
  deleteAdminPlan,
  getAdminPlan,
  listAdminPlans,
  updateAdminPlan,
} from "@/server/admin-plans-service";
import { listAuditLogs } from "@/server/admin-audit";

const dbPath = path.join(os.tmpdir(), `health-p7t01-plans-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

let db: ReturnType<typeof drizzle<typeof schema>>;

beforeAll(async () => {
  delete (globalThis as unknown as { __db?: unknown }).__db;
  const sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  await db.insert(schema.users).values([{ id: "admin-1", email: "a@example.com", status: "active" }]);
  await db.insert(schema.subscriptionPlans).values([
    { id: "plan-free", key: "free", nameFa: "رایگان", limitsJson: JSON.stringify({ aiRequestsPerDay: 10, photoAnalysesPerDay: 0 }), sortOrder: 0, isActive: true },
  ]);
});

describe("P7-T01 admin plans", () => {
  it("lists plans with parsed limits", async () => {
    const { plans } = await listAdminPlans();
    expect(plans.some((p) => p.key === "free")).toBe(true);
    const free = plans.find((p) => p.key === "free")!;
    expect(free.limitsJson.aiRequestsPerDay).toBe(10);
    expect(free.isActive).toBe(true);
  });

  it("creates a plan with limits and price", async () => {
    const created = await createAdminPlan(
      {
        key: "premium",
        nameFa: "پریمیوم",
        priceMonthlyToman: 49_900,
        priceYearlyToman: 499_000,
        limitsJson: { photoAnalysesPerDay: 20, aiRequestsPerDay: 200, mealPlansPerMonth: 4, recipesAccess: "all", advancedReports: true },
        sortOrder: 1,
      },
      "admin-1",
    );
    expect(created.plan!.key).toBe("premium");
    expect(created.plan!.priceMonthlyToman).toBe(49_900);
    expect(created.plan!.limitsJson.photoAnalysesPerDay).toBe(20);
    expect(created.plan!.limitsJson.recipesAccess).toBe("all");

    await expect(
      createAdminPlan({ key: "premium", nameFa: "تکراری" }, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);
    await expect(
      createAdminPlan({ key: "Bad Key", nameFa: "x" }, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);
    await expect(
      createAdminPlan({ key: "ok", nameFa: "x", priceMonthlyToman: -5 }, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);
  });

  it("updates a plan's limits, price, order and active state", async () => {
    const created = await createAdminPlan({ key: "pro", nameFa: "پرو", limitsJson: { aiRequestsPerDay: 500 } }, "admin-1");
    const id = created.plan!.id;

    const updated = await updateAdminPlan(
      id,
      {
        key: "pro",
        nameFa: "پرو / حرفه‌ای",
        priceMonthlyToman: 99_900,
        limitsJson: { photoAnalysesPerDay: 100, aiRequestsPerDay: 1000, dataExport: true, recipesAccess: "all" },
        sortOrder: 2,
        isActive: false,
      },
      "admin-1",
    );
    expect(updated!.plan!.nameFa).toBe("پرو / حرفه‌ای");
    expect(updated!.plan!.priceMonthlyToman).toBe(99_900);
    expect(updated!.plan!.limitsJson.aiRequestsPerDay).toBe(1000);
    expect(updated!.plan!.limitsJson.dataExport).toBe(true);
    expect(updated!.plan!.sortOrder).toBe(2);
    expect(updated!.plan!.isActive).toBe(false);

    // unknown limit key rejected
    await expect(
      updateAdminPlan(id, { limitsJson: { bogusLimit: 1 } }, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);

    // duplicate key rejected
    await expect(
      updateAdminPlan(id, { key: "free" }, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);

    expect(await updateAdminPlan("nope", { nameFa: "x" }, "admin-1")).toBeNull();
  });

  it("reads a single plan", async () => {
    const plan = await getAdminPlan("plan-free");
    expect(plan!.key).toBe("free");
    expect(await getAdminPlan("nope")).toBeNull();
  });

  it("deletes a plan but blocks deletion when a subscription references it", async () => {
    const created = await createAdminPlan({ key: "delete_me", nameFa: "حذف‌شونده" }, "admin-1");
    const del = await deleteAdminPlan(created.plan!.id, "admin-1");
    expect(del!.ok).toBe(true);
    expect(await deleteAdminPlan("nope", "admin-1")).toBeNull();

    // free plan has an active subscription → guard blocks deletion
    await db.insert(schema.subscriptions).values({
      id: "sub-1", userId: "admin-1", planId: "plan-free", status: "active",
      currentPeriodEnd: new Date(Date.now() + 86_400_000),
    });
    await expect(deleteAdminPlan("plan-free", "admin-1")).rejects.toBeInstanceOf(AdminInputError);
  });

  it("writes audit entries for every plan mutation", async () => {
    const logs = await listAuditLogs(["security.audit.view"], { limit: 300 });
    const actions = logs.map((l) => l.action);
    expect(actions).toContain("plan.create");
    expect(actions).toContain("plan.update");
    expect(actions).toContain("plan.delete");
  });
});
