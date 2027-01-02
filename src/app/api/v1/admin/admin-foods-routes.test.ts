/**
 * P6-T03 — admin food-management routes (real SQLite, real handlers, real
 * RBAC). Sessions are real signed tokens; only the cookie jar is mocked.
 * Covers list/create, detail, update, verify, flag, deactivate,
 * nutrients, and merge, with 401/403/404/422 gating.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "@/data/schema";
import { createSessionToken, SESSION_COOKIE } from "@/server/auth";
import { PERMISSIONS, ROLES, ROLE_PERMISSIONS } from "@/data/seed-data";

const dbPath = path.join(os.tmpdir(), `health-p6t03-routes-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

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

type FoodsListRoute = typeof import("@/app/api/v1/admin/foods/route");
type FoodItemRoute = typeof import("@/app/api/v1/admin/foods/[id]/route");
type FoodVerifyRoute = typeof import("@/app/api/v1/admin/foods/[id]/verify/route");
type FoodFlagRoute = typeof import("@/app/api/v1/admin/foods/[id]/flag/route");
type FoodDeactivateRoute = typeof import("@/app/api/v1/admin/foods/[id]/deactivate/route");
type FoodNutrientsRoute = typeof import("@/app/api/v1/admin/foods/[id]/nutrients/route");
type FoodMergeRoute = typeof import("@/app/api/v1/admin/foods/merge/route");
let listRoute: FoodsListRoute;
let itemRoute: FoodItemRoute;
let verifyRoute: FoodVerifyRoute;
let flagRoute: FoodFlagRoute;
let deactivateRoute: FoodDeactivateRoute;
let nutrientsRoute: FoodNutrientsRoute;
let mergeRoute: FoodMergeRoute;

function loginAs(userId: string) {
  cookieJar.set(SESSION_COOKIE, createSessionToken(userId));
}

function req(path: string, method: string, body?: unknown) {
  const init: RequestInit = { method, headers: { "Content-Type": "application/json" } };
  if (body !== undefined && method !== "GET" && method !== "HEAD") {
    init.body = JSON.stringify(body);
  }
  return new Request(`http://localhost${path}`, init);
}

function itemCtx(id: string) {
  return { params: Promise.resolve({ id }) };
}

function foodIdFrom(path: string) {
  const segs = path.split("/");
  return segs[segs.indexOf("foods") + 1]!;
}

async function post(path: string, body?: unknown, route?: { POST: (r: Request, c: { params: Promise<{ id: string }> }) => Promise<Response> }) {
  const id = path.includes("/api/v1/admin/foods/") && !path.endsWith("/api/v1/admin/foods") ? foodIdFrom(path) : undefined;
  const res = route
    ? await route.POST(req(path, "POST", body), itemCtx(id ?? ""))
    : await listRoute.POST(req(path, "POST", body));
  return { res, body: await res.json().catch(() => ({})) };
}

async function patch(path: string, body: unknown, route: { PATCH: (r: Request, c: unknown) => Promise<Response> } = itemRoute as never) {
  const [pathname] = path.split("?");
  const res = await route.PATCH(req(pathname, "PATCH", body), { params: Promise.resolve({ id: pathname.split("/").pop()! }) });
  return { res, body: await res.json().catch(() => ({})) };
}

beforeAll(async () => {
  delete (globalThis as unknown as { __db?: unknown }).__db;
  const sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });

  await db.insert(schema.adminRoles).values(
    ROLES.map((r) => ({ id: r.id, key: r.key, nameFa: r.nameFa, description: r.description, isSystem: r.isSystem })),
  );
  await db.insert(schema.adminPermissions).values(
    PERMISSIONS.map((p) => ({ id: p.id, key: p.key, description: p.description })),
  );
  const entries: Array<{ roleId: string; permissionId: string }> = [];
  for (const role of ROLES) {
    for (const permKey of ROLE_PERMISSIONS[role.key] ?? []) {
      const perm = PERMISSIONS.find((p) => p.key === permKey)!;
      entries.push({ roleId: role.id, permissionId: perm.id });
    }
  }
  await db.insert(schema.adminRolePermissions).values(entries);
  await db.insert(schema.users).values([
    { id: "admin-super", email: "super@example.com", status: "active" },
    { id: "editor-nutrition", email: "editor@example.com", status: "active" },
    { id: "user-plain", email: "plain@example.com", status: "active" },
    { id: "user-viewer", email: "viewer@example.com", status: "active" },
  ]);
  await db.insert(schema.userAdminRoles).values([
    { userId: "admin-super", roleId: "role_super_admin" },
    { userId: "editor-nutrition", roleId: "role_nutrition_editor" },
    { userId: "user-viewer", roleId: "role_analyst" },
  ]);
  await db.insert(schema.foodSources).values([
    { id: "src-usda", key: "usda", nameFa: "USDA" },
    { id: "src-internal", key: "internal_ir", nameFa: "داشبورد داخلی" },
  ]);

  listRoute = await import("@/app/api/v1/admin/foods/route");
  itemRoute = await import("@/app/api/v1/admin/foods/[id]/route");
  verifyRoute = await import("@/app/api/v1/admin/foods/[id]/verify/route");
  flagRoute = await import("@/app/api/v1/admin/foods/[id]/flag/route");
  deactivateRoute = await import("@/app/api/v1/admin/foods/[id]/deactivate/route");
  nutrientsRoute = await import("@/app/api/v1/admin/foods/[id]/nutrients/route");
  mergeRoute = await import("@/app/api/v1/admin/foods/merge/route");
});

async function createFood(nameFa: string, overrides: Record<string, unknown> = {}) {
  loginAs("admin-super");
  const { res, body } = await post("/api/v1/admin/foods", {
    nameFa,
    category: "grain",
    sourceId: "src-usda",
    sourceRef: "fdc-x",
    aliases: ["نام مستعار"],
    nutrients: { energy_kcal: 120, protein_g: 4 },
    portions: [{ unit: "cup", labelFa: "لیوان", gramsPerUnit: 180 }],
    ...overrides,
  });
  expect(res.status).toBe(201);
  return body.food as { id: string };
}

describe("P6-T03 admin food routes", () => {
  it("requires authentication (401 without session)", async () => {
    cookieJar.clear();
    const { res } = await post("/api/v1/admin/foods");
    expect(res.status).toBe(401);
  });

  it("blocks non-admin users (403)", async () => {
    loginAs("user-plain");
    const { res } = await post("/api/v1/admin/foods", { nameFa: "غذا" });
    expect(res.status).toBe(403);
    const listRes = await listRoute.GET(req("/api/v1/admin/foods", "GET"));
    expect(listRes.status).toBe(403);
  });

  it("blocks a user without the foods permission (403)", async () => {
    loginAs("user-viewer");
    const { res } = await post("/api/v1/admin/foods", { nameFa: "غذا" });
    expect(res.status).toBe(403);
  });

  it("lists foods with filters as JSON", async () => {
    await createFood("برنج سفید");
    await createFood("گردو");
    loginAs("editor-nutrition");
    const res = await listRoute.GET(req("/api/v1/admin/foods?search=برنج&includeInactive=true", "GET"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.foods.length).toBe(1);
    expect(body.foods[0].nameFa).toBe("برنج سفید");
    expect(body.foods[0].verificationStatus).toBe("estimated");
  });

  it("creates a food and returns it with detail", async () => {
    loginAs("editor-nutrition");
    const { res, body } = await post("/api/v1/admin/foods", {
      nameFa: "عدس پخته",
      category: "legume",
      preparationMethod: "cooked",
      sourceId: "src-internal",
      sourceRef: "internal-1",
      sourceVersion: "1.0",
      aliases: ["عدس"],
      nutrients: { energy_kcal: 120, protein_g: 9, fiber_g: 8 },
    });
    expect(res.status).toBe(201);
    expect(body.food.verificationStatus).toBe("estimated");
    expect(body.food.aliases).toEqual(["عدس"]);
    expect(body.food.nutrients).toHaveLength(3);
  });

  it("rejects invalid input with 422", async () => {
    loginAs("admin-super");
    const { res } = await post("/api/v1/admin/foods", { nameFa: "" });
    expect(res.status).toBe(422);
    const { res: badCategory } = await post("/api/v1/admin/foods", { nameFa: "غذا", category: "nope" });
    expect(badCategory.status).toBe(422);
  });

  it("gets and updates a food detail", async () => {
    const food = await createFood("غذا ویرایش");
    loginAs("editor-nutrition");
    const detailRes = await itemRoute.GET(req(`/api/v1/admin/foods/${food.id}`, "GET"), { params: Promise.resolve({ id: food.id }) });
    expect(detailRes.status).toBe(200);
    const detail = await detailRes.json();
    expect(detail.food.source.key).toBe("usda");

    const { res, body } = await patch(`/api/v1/admin/foods/${food.id}`, {
      nameFa: "غذا ویرایش‌شده",
      category: "nut",
      aliases: ["عکس جدید"],
      nutrients: { energy_kcal: 300 },
    });
    expect(res.status).toBe(200);
    expect(body.food.nameFa).toBe("غذا ویرایش‌شده");
    expect(body.food.aliases).toContain("عکس جدید");
  });

  it("returns 404 for unknown foods", async () => {
    loginAs("admin-super");
    const res = await itemRoute.GET(req("/api/v1/admin/foods/nope", "GET"), { params: Promise.resolve({ id: "nope" }) });
    expect(res.status).toBe(404);
    const { res: patchRes } = await patch("/api/v1/admin/foods/nope", { nameFa: "x" });
    expect(patchRes.status).toBe(404);
    const { res: verifyRes } = await post("/api/v1/admin/foods/nope/verify", undefined, verifyRoute as never);
    expect(verifyRes.status).toBe(404);
    const { res: deactRes } = await post("/api/v1/admin/foods/nope/deactivate", undefined, deactivateRoute as never);
    expect(deactRes.status).toBe(404);
    const nutrRes = await nutrientsRoute.PUT(req("/api/v1/admin/foods/nope/nutrients", "PUT", { nutrients: { energy_kcal: 1 } }), { params: Promise.resolve({ id: "nope" }) });
    expect(nutrRes.status).toBe(404);
  });

  it("verifies a food", async () => {
    const food = await createFood("غذا تأیید");
    loginAs("editor-nutrition");
    const { res, body } = await post(`/api/v1/admin/foods/${food.id}/verify`, undefined, verifyRoute as never);
    expect(res.status).toBe(200);
    expect(body.verificationStatus).toBe("verified");
    const detail = await (await itemRoute.GET(req(`/api/v1/admin/foods/${food.id}`, "GET"), { params: Promise.resolve({ id: food.id }) })).json();
    expect(detail.food.verificationStatus).toBe("verified");
    expect(detail.food.verifiedBy).toBe("editor-nutrition");
  });

  it("flags suspicious data with a reason (and 422 without it)", async () => {
    const food = await createFood("غذا مشکوک");
    loginAs("editor-nutrition");
    const { res, body } = await post(`/api/v1/admin/foods/${food.id}/flag`, { reason: "مقادیر غیرعادی" }, flagRoute as never);
    expect(res.status).toBe(200);
    expect(body.flagged).toBe(true);
    const { res: noReason } = await post(`/api/v1/admin/foods/${food.id}/flag`, { reason: "" }, flagRoute as never);
    expect(noReason.status).toBe(422);
  });

  it("deactivates a food (soft removal)", async () => {
    const food = await createFood("غذا غیرفعال");
    loginAs("editor-nutrition");
    const { res, body } = await post(`/api/v1/admin/foods/${food.id}/deactivate`, undefined, deactivateRoute as never);
    expect(res.status).toBe(200);
    expect(body.isActive).toBe(false);
    const listed = await (await listRoute.GET(req("/api/v1/admin/foods?includeInactive=true", "GET"))).json();
    expect(listed.foods.find((f: { id: string; isActive: boolean }) => f.id === food.id).isActive).toBe(false);
  });

  it("bulk replaces nutrients", async () => {
    const food = await createFood("غذا مواد مغذی");
    loginAs("admin-super");
    const res = await nutrientsRoute.PUT(req(`/api/v1/admin/foods/${food.id}/nutrients`, "PUT", { nutrients: { energy_kcal: 400, fat_g: 15 } }), { params: Promise.resolve({ id: food.id }) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.nutrients).toEqual({ energy_kcal: 400, fat_g: 15 });
  });

  it("merges a duplicate into the target", async () => {
    const source = await createFood("غذا ادغام‌شده");
    const target = await createFood("غذا اصلی");
    loginAs("editor-nutrition");
    const { res, body } = await post("/api/v1/admin/foods/merge", { sourceId: source.id, targetId: target.id }, mergeRoute as never);
    expect(res.status).toBe(200);
    expect(body.sourceDeactivated).toBe(true);
    const targetDetail = await (await itemRoute.GET(req(`/api/v1/admin/foods/${target.id}`, "GET"), { params: Promise.resolve({ id: target.id }) })).json();
    expect(targetDetail.food.aliases).toContain("نام مستعار");
    const sourceDetail = await (await itemRoute.GET(req(`/api/v1/admin/foods/${source.id}`, "GET"), { params: Promise.resolve({ id: source.id }) })).json();
    expect(sourceDetail.food.isActive).toBe(false);
  });

  it("rejects merging into itself with 422", async () => {
    const food = await createFood("غذا یکسان");
    loginAs("editor-nutrition");
    const { res } = await post("/api/v1/admin/foods/merge", { sourceId: food.id, targetId: food.id }, mergeRoute as never);
    expect(res.status).toBe(422);
  });
});
