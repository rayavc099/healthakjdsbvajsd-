/**
 * P6-T04 — admin content routes (real SQLite, real handlers, real RBAC).
 * Sessions are real signed tokens; only the cookie jar is mocked.
 * Covers recipes (create/detail/update/status/verify), exercises
 * (create/detail/update/status/verify), and workout plans (list/detail/
 * update/deactivate) with 401/403/404/422 gating.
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

const dbPath = path.join(os.tmpdir(), `health-p6t04-routes-${Date.now()}.db`);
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

type RecipesListRoute = typeof import("@/app/api/v1/admin/recipes/route");
type RecipeItemRoute = typeof import("@/app/api/v1/admin/recipes/[id]/route");
type RecipeStatusRoute = typeof import("@/app/api/v1/admin/recipes/[id]/status/route");
type RecipeVerifyRoute = typeof import("@/app/api/v1/admin/recipes/[id]/verify/route");
type ExercisesListRoute = typeof import("@/app/api/v1/admin/exercises/route");
type ExerciseItemRoute = typeof import("@/app/api/v1/admin/exercises/[id]/route");
type ExerciseStatusRoute = typeof import("@/app/api/v1/admin/exercises/[id]/status/route");
type ExerciseVerifyRoute = typeof import("@/app/api/v1/admin/exercises/[id]/verify/route");
type PlansListRoute = typeof import("@/app/api/v1/admin/workout-plans/route");
type PlanItemRoute = typeof import("@/app/api/v1/admin/workout-plans/[id]/route");
type PlanDeactivateRoute = typeof import("@/app/api/v1/admin/workout-plans/[id]/deactivate/route");

let recipesList: RecipesListRoute;
let recipeItem: RecipeItemRoute;
let recipeStatus: RecipeStatusRoute;
let recipeVerify: RecipeVerifyRoute;
let exercisesList: ExercisesListRoute;
let exerciseItem: ExerciseItemRoute;
let exerciseStatus: ExerciseStatusRoute;
let exerciseVerify: ExerciseVerifyRoute;
let plansList: PlansListRoute;
let planItem: PlanItemRoute;
let planDeactivate: PlanDeactivateRoute;

function loginAs(userId: string) {
  cookieJar.set(SESSION_COOKIE, createSessionToken(userId));
}

function req(path: string, method: string, body?: unknown) {
  const init: RequestInit = { method, headers: { "Content-Type": "application/json" } };
  if (body !== undefined && method !== "GET") {
    init.body = JSON.stringify(body);
  }
  return new Request(`http://localhost${path}`, init);
}

function idFrom(path: string) {
  const segs = path.split("/");
  return segs[segs.indexOf("admin") + 2]!;
}

async function post(path: string, body?: unknown, route?: { POST: (r: Request, c: { params: Promise<{ id: string }> }) => Promise<Response> }) {
  let target = route;
  if (!target) {
    if (path.includes("/exercises")) target = exercisesList;
    else if (path.includes("/workout-plans")) target = plansList;
    else target = recipesList;
  }
  const id = path.includes("/admin/") && path.split("/").length > 6 ? idFrom(path) : undefined;
  const res = await target.POST(req(path, "POST", body), { params: Promise.resolve({ id: id ?? "" }) });
  return { res, body: await res.json().catch(() => ({})) };
}

async function patch(path: string, body: unknown, route: { PATCH: (r: Request, c: { params: Promise<{ id: string }> }) => Promise<Response> }) {
  const id = idFrom(path);
  const res = await route.PATCH(req(path, "PATCH", body), { params: Promise.resolve({ id }) });
  return { res, body: await res.json().catch(() => ({})) };
}

async function get(path: string, route: { GET: (r: Request, c: { params: Promise<{ id: string }> }) => Promise<Response> }) {
  const id = idFrom(path);
  const res = await route.GET(req(path, "GET"), { params: Promise.resolve({ id }) });
  return { res, body: await res.json().catch(() => ({})) };
}

async function put(path: string, body: unknown, route: { PUT: (r: Request, c: { params: Promise<{ id: string }> }) => Promise<Response> }) {
  const id = idFrom(path);
  const res = await route.PUT(req(path, "PUT", body), { params: Promise.resolve({ id }) });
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
    { id: "trainer", email: "trainer@example.com", status: "active" },
    { id: "user-plain", email: "plain@example.com", status: "active" },
    { id: "user-viewer", email: "viewer@example.com", status: "active" },
  ]);
  await db.insert(schema.userAdminRoles).values([
    { userId: "admin-super", roleId: "role_super_admin" },
    { userId: "editor-nutrition", roleId: "role_nutrition_editor" },
    { userId: "trainer", roleId: "role_fitness_editor" },
    { userId: "user-viewer", roleId: "role_analyst" },
  ]);
  await db.insert(schema.foodItems).values([
    { id: "food-rice", nameFa: "برنج", category: "grain", searchKey: "برنج" },
  ]);
  await db.insert(schema.foodNutrients).values([
    { id: "n1", foodItemId: "food-rice", nutrientKey: "energy_kcal", amountPer100g: 350, unit: "kcal" },
    { id: "n2", foodItemId: "food-rice", nutrientKey: "protein_g", amountPer100g: 7, unit: "g" },
    { id: "n3", foodItemId: "food-rice", nutrientKey: "carbs_g", amountPer100g: 75, unit: "g" },
    { id: "n4", foodItemId: "food-rice", nutrientKey: "fat_g", amountPer100g: 2.5, unit: "g" },
  ]);

  recipesList = await import("@/app/api/v1/admin/recipes/route");
  recipeItem = await import("@/app/api/v1/admin/recipes/[id]/route");
  recipeStatus = await import("@/app/api/v1/admin/recipes/[id]/status/route");
  recipeVerify = await import("@/app/api/v1/admin/recipes/[id]/verify/route");
  exercisesList = await import("@/app/api/v1/admin/exercises/route");
  exerciseItem = await import("@/app/api/v1/admin/exercises/[id]/route");
  exerciseStatus = await import("@/app/api/v1/admin/exercises/[id]/status/route");
  exerciseVerify = await import("@/app/api/v1/admin/exercises/[id]/verify/route");
  plansList = await import("@/app/api/v1/admin/workout-plans/route");
  planItem = await import("@/app/api/v1/admin/workout-plans/[id]/route");
  planDeactivate = await import("@/app/api/v1/admin/workout-plans/[id]/deactivate/route");
});

async function createRecipe(titleFa: string, overrides: Record<string, unknown> = {}) {
  loginAs("editor-nutrition");
  const { res, body } = await post("/api/v1/admin/recipes", {
    titleFa,
    servings: 2,
    ingredients: [{ foodItemId: "food-rice", ingredientNameFa: "برنج", amountGrams: 200 }],
    ...overrides,
  });
  expect(res.status).toBe(201);
  return body.recipe as { id: string };
}

async function createExercise(nameFa: string, overrides: Record<string, unknown> = {}) {
  loginAs("trainer");
  const { res, body } = await post("/api/v1/admin/exercises", {
    nameFa,
    category: "strength",
    primaryMuscle: "chest",
    difficulty: "beginner",
    ...overrides,
  });
  expect(res.status).toBe(201);
  return body.exercise as { id: string };
}

describe("P6-T04 admin content routes", () => {
  it("requires authentication (401 without session)", async () => {
    cookieJar.clear();
    const { res } = await post("/api/v1/admin/recipes");
    expect(res.status).toBe(401);
  });

  it("blocks non-admin users (403)", async () => {
    loginAs("user-plain");
    const { res } = await post("/api/v1/admin/recipes", { titleFa: "غذا" });
    expect(res.status).toBe(403);
    const listRes = await recipesList.GET(req("/api/v1/admin/recipes", "GET"));
    expect(listRes.status).toBe(403);
  });

  it("gates recipes behind recipes.edit", async () => {
    loginAs("user-viewer");
    const { res } = await post("/api/v1/admin/recipes", { titleFa: "غذا" });
    expect(res.status).toBe(403);
    loginAs("trainer"); // fitness editor has no recipes.edit
    const { res: recipeRes } = await post("/api/v1/admin/recipes", { titleFa: "غذا" });
    expect(recipeRes.status).toBe(403);
  });

  it("gates exercises behind exercises.edit", async () => {
    loginAs("editor-nutrition"); // nutrition editor has no exercises.edit
    const { res } = await post("/api/v1/admin/exercises", { nameFa: "حرکت" });
    expect(res.status).toBe(403);
    loginAs("user-viewer");
    const { res: planRes } = await post("/api/v1/admin/workout-plans", { titleFa: "برنامه" });
    expect(planRes.status).toBe(403);
  });

  it("creates a recipe and computes nutrition automatically", async () => {
    loginAs("editor-nutrition");
    const { res, body } = await post("/api/v1/admin/recipes", {
      titleFa: "پلو تطهیر",
      servings: 4,
      ingredients: [{ foodItemId: "food-rice", ingredientNameFa: "برنج", amountGrams: 400 }],
      steps: [{ stepOrder: 1, bodyFa: "پخت" }],
    });
    expect(res.status).toBe(201);
    expect(body.recipe.nutrition.kcalPerServing).toBe(350);
    expect(body.recipe.status).toBe("draft");
  });

  it("rejects invalid recipe input with 422", async () => {
    loginAs("editor-nutrition");
    const { res } = await post("/api/v1/admin/recipes", { titleFa: "" });
    expect(res.status).toBe(422);
    const { res: badFood } = await post("/api/v1/admin/recipes", {
      titleFa: "غذا",
      ingredients: [{ foodItemId: "food-nope", ingredientNameFa: "x", amountGrams: 1 }],
    });
    expect(badFood.status).toBe(422);
  });

  it("lists, gets and updates a recipe", async () => {
    const food = await createRecipe("غذا لیست");
    loginAs("editor-nutrition");
    const listRes = await recipesList.GET(req("/api/v1/admin/recipes?search=غذا", "GET"));
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.total).toBe(1);

    const { res, body } = await get(`/api/v1/admin/recipes/${food.id}`, recipeItem);
    expect(res.status).toBe(200);
    expect(body.recipe.ingredients).toHaveLength(1);

    const { res: patchRes, body: patchBody } = await patch(`/api/v1/admin/recipes/${food.id}`, { titleFa: "غذا لیست‌شده" }, recipeItem);
    expect(patchRes.status).toBe(200);
    expect(patchBody.recipe.titleFa).toBe("غذا لیست‌شده");
  });

  it("verifies a recipe and gates publishing", async () => {
    const food = await createRecipe("غذا انتشار");
    loginAs("editor-nutrition");
    const { res: pubRes, body: pubBody } = await post(`/api/v1/admin/recipes/${food.id}/status`, { status: "published" }, recipeStatus);
    expect(pubRes.status).toBe(422);
    expect(pubBody.code).toBe("NOT_VERIFIED");

    const { res: verRes, body: verBody } = await post(`/api/v1/admin/recipes/${food.id}/verify`, undefined, recipeVerify);
    expect(verRes.status).toBe(200);
    expect(verBody.verifiedBy).toBe("editor-nutrition");

    const { res: pub2Res, body: pub2Body } = await post(`/api/v1/admin/recipes/${food.id}/status`, { status: "published" }, recipeStatus);
    expect(pub2Res.status).toBe(200);
    expect(pub2Body.status).toBe("published");
  });

  it("returns 404 for unknown entities", async () => {
    loginAs("editor-nutrition");
    const { res: r } = await get("/api/v1/admin/recipes/nope", recipeItem);
    expect(r.status).toBe(404);
    const { res: p } = await patch("/api/v1/admin/recipes/nope", { titleFa: "x" }, recipeItem);
    expect(p.status).toBe(404);
    const { res: v } = await post("/api/v1/admin/recipes/nope/verify", undefined, recipeVerify);
    expect(v.status).toBe(404);
    loginAs("trainer");
    const { res: e } = await get("/api/v1/admin/exercises/nope", exerciseItem);
    expect(e.status).toBe(404);
    const { res: pl } = await get("/api/v1/admin/workout-plans/nope", planItem);
    expect(pl.status).toBe(404);
    const { res: pd } = await post("/api/v1/admin/workout-plans/nope/deactivate", undefined, planDeactivate);
    expect(pd.status).toBe(404);
  });

  it("creates an exercise with licensed media and rejects unlicensed media (422)", async () => {
    loginAs("trainer");
    const { res, body } = await post("/api/v1/admin/exercises", {
      nameFa: "دمبل پریس",
      media: [{ mediaType: "video", url: "https://example.com/v.mp4", licenseNote: "cc-by-4.0", licenseSource: "youtube" }],
    });
    expect(res.status).toBe(201);
    expect(body.exercise.media[0].licenseNote).toBe("cc-by-4.0");

    const { res: noLicense } = await post("/api/v1/admin/exercises", {
      nameFa: "بد",
      media: [{ mediaType: "image", url: "u", licenseNote: "" }],
    });
    expect(noLicense.status).toBe(422);
    const { res: badCat } = await post("/api/v1/admin/exercises", { nameFa: "بد", category: "nope" });
    expect(badCat.status).toBe(422);
  });

  it("verifies an exercise, gates publishing and updates it", async () => {
    const ex = await createExercise("لیفت قفس");
    loginAs("trainer");
    const { res: pubRes } = await post(`/api/v1/admin/exercises/${ex.id}/status`, { status: "published" }, exerciseStatus);
    expect(pubRes.status).toBe(422);
    const { res: verRes } = await post(`/api/v1/admin/exercises/${ex.id}/verify`, undefined, exerciseVerify);
    expect(verRes.status).toBe(200);
    const { res: pub2Res, body: pub2Body } = await post(`/api/v1/admin/exercises/${ex.id}/status`, { status: "published" }, exerciseStatus);
    expect(pub2Res.status).toBe(200);
    expect(pub2Body.status).toBe("published");

    const { res: getRes, body: getBody } = await get(`/api/v1/admin/exercises/${ex.id}`, exerciseItem);
    expect(getRes.status).toBe(200);
    expect(getBody.exercise.verifiedBy).toBe("trainer");

    const { res: patchRes, body: patchBody } = await patch(`/api/v1/admin/exercises/${ex.id}`, { nameFa: "لیفت قفس‌شده" }, exerciseItem);
    expect(patchRes.status).toBe(200);
    expect(patchBody.exercise.nameFa).toBe("لیفت قفس‌شده");
  });

  it("lists exercises with filters", async () => {
    await createExercise("پرش BOX", { category: "cardio", difficulty: "advanced" });
    loginAs("trainer");
    const listRes = await exercisesList.GET(req("/api/v1/admin/exercises?category=cardio", "GET"));
    expect(listRes.status).toBe(200);
    const body = await listRes.json();
    expect(body.exercises.every((x: { category: string }) => x.category === "cardio")).toBe(true);
  });

  it("creates, gets, updates and soft-deactivates a workout plan", async () => {
    const ex = await createExercise("حرکت برنامه");
    loginAs("trainer");
    const { res, body } = await post("/api/v1/admin/workout-plans", {
      titleFa: "برنامه هفته",
      goalType: "strength",
      exercises: [{ exerciseId: ex.id, weekDayCode: "sat", targetSets: 3, targetReps: 10 }],
    });
    expect(res.status).toBe(201);
    const planId = body.plan.id;
    expect(body.plan.exercises).toHaveLength(1);

    const { res: getRes, body: getBody } = await get(`/api/v1/admin/workout-plans/${planId}`, planItem);
    expect(getRes.status).toBe(200);
    expect(getBody.plan.goalType).toBe("strength");

    const { res: patchRes, body: patchBody } = await patch(`/api/v1/admin/workout-plans/${planId}`, { titleFa: "برنامه هفته‌شده" }, planItem);
    expect(patchRes.status).toBe(200);
    expect(patchBody.plan.titleFa).toBe("برنامه هفته‌شده");

    const { res: badDayRes } = await patch(`/api/v1/admin/workout-plans/${planId}`, { exercises: [{ exerciseId: ex.id, weekDayCode: "nope" }] }, planItem);
    expect(badDayRes.status).toBe(422);

    const { res: deactRes, body: deactBody } = await post(`/api/v1/admin/workout-plans/${planId}/deactivate`, undefined, planDeactivate);
    expect(deactRes.status).toBe(200);
    expect(deactBody.isActive).toBe(false);

    const listRes = await plansList.GET(req("/api/v1/admin/workout-plans", "GET"));
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.plans.find((p: { id: string }) => p.id === planId)).toBeUndefined();
    const listIncl = await plansList.GET(req("/api/v1/admin/workout-plans?includeInactive=true", "GET"));
    const listInclBody = await listIncl.json();
    expect(listInclBody.plans.find((p: { id: string; isActive: boolean }) => p.id === planId).isActive).toBe(false);
  });
});
