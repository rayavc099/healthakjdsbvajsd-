/**
 * P4-T01 — the AI Gateway HTTP routes (real SQLite database, real handlers).
 *
 * The routes are the contract the admin panel and the app see:
 *   GET  /api/v1/ai/gateway/status    — gateway state (no secrets)
 *   POST /api/v1/ai/gateway/kill-switch — admin toggle (401/403/422/200)
 *   PUT  /api/v1/ai/gateway/config    — admin model/provider config
 *   POST /api/v1/ai/gateway/test      — admin connection probe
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

const dbPath = path.join(os.tmpdir(), `health-p4t01-routes-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

const USER = "user_p4t01_routes";
const ADMIN = "admin_p4t01_routes";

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

type StatusRoute = typeof import("@/app/api/v1/ai/gateway/status/route");
type KillSwitchRoute = typeof import("@/app/api/v1/ai/gateway/kill-switch/route");
type ConfigRoute = typeof import("@/app/api/v1/ai/gateway/config/route");
type TestRoute = typeof import("@/app/api/v1/ai/gateway/test/route");
let statusRoute: StatusRoute;
let killSwitchRoute: KillSwitchRoute;
let configRoute: ConfigRoute;
let testRoute: TestRoute;
let sqlite: Database.Database;
let db: ReturnType<typeof drizzle<typeof schema>>;

function setSession(userId: string) {
  cookieJar.set(SESSION_COOKIE, createSessionToken(userId));
}

function clearSession() {
  cookieJar.clear();
}

beforeAll(async () => {
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  migrate(drizzle(sqlite, { schema }), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  db = drizzle(sqlite, { schema });

  await db.insert(schema.users).values([
    { id: USER, phone: "+989120000101", timezone: "Asia/Tehran", locale: "fa" },
    { id: ADMIN, phone: "+989120000102", timezone: "Asia/Tehran", locale: "fa" },
  ]);
  const [role] = await db
    .select()
    .from(schema.adminRoles)
    .where(eq(schema.adminRoles.key, "super_admin"))
    .limit(1);
  if (!role) {
    await db.insert(schema.adminRoles).values({
      id: "role_super_admin_routes",
      key: "super_admin",
      nameFa: "مدیر کل",
      isSystem: true,
    });
    const [created] = await db
      .select()
      .from(schema.adminRoles)
      .where(eq(schema.adminRoles.key, "super_admin"))
      .limit(1);
    await db.insert(schema.userAdminRoles).values({ userId: ADMIN, roleId: created.id });
  } else {
    await db.insert(schema.userAdminRoles).values({ userId: ADMIN, roleId: role.id });
  }

  statusRoute = await import("@/app/api/v1/ai/gateway/status/route");
  killSwitchRoute = await import("@/app/api/v1/ai/gateway/kill-switch/route");
  configRoute = await import("@/app/api/v1/ai/gateway/config/route");
  testRoute = await import("@/app/api/v1/ai/gateway/test/route");
});

afterAll(async () => {
  sqlite.close();
  fs.rmSync(dbPath, { force: true });
});

describe("GET /api/v1/ai/gateway/status", () => {
  it("refuses unauthenticated calls", async () => {
    clearSession();
    const res = await statusRoute.GET();
    expect(res.status).toBe(401);
  });

  it("returns gateway state with no secrets", async () => {
    setSession(USER);
    const res = await statusRoute.GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.gateway.mode).toBe("simulated");
    expect(body.gateway.killSwitchActive).toBe(false);
    expect(JSON.stringify(body)).not.toContain("API_KEY");
    expect(JSON.stringify(body)).not.toContain("sk-");
  });
});

describe("POST /api/v1/ai/gateway/kill-switch", () => {
  it("refuses unauthenticated and non-admin callers", async () => {
    clearSession();
    expect((await killSwitchRoute.POST(new Request("http://x", { method: "POST", body: JSON.stringify({ active: true }) }))).status).toBe(401);

    setSession(USER);
    const forbidden = await killSwitchRoute.POST(
      new Request("http://x", { method: "POST", body: JSON.stringify({ active: true }) }),
    );
    expect(forbidden.status).toBe(403);
  });

  it("rejects a non-boolean body", async () => {
    setSession(ADMIN);
    const res = await killSwitchRoute.POST(
      new Request("http://x", { method: "POST", body: JSON.stringify({ active: "yes" }) }),
    );
    expect(res.status).toBe(422);
  });

  it("toggles the switch for an admin and the status reflects it", async () => {
    setSession(ADMIN);
    const res = await killSwitchRoute.POST(
      new Request("http://x", { method: "POST", body: JSON.stringify({ active: true }) }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.gateway.killSwitchActive).toBe(true);

    const statusRes = await statusRoute.GET();
    expect((await statusRes.json()).gateway.killSwitchActive).toBe(true);

    const off = await killSwitchRoute.POST(
      new Request("http://x", { method: "POST", body: JSON.stringify({ active: false }) }),
    );
    expect((await off.json()).gateway.killSwitchActive).toBe(false);
  });
});

describe("PUT /api/v1/ai/gateway/config", () => {
  it("refuses non-admin callers", async () => {
    setSession(USER);
    const res = await configRoute.PUT(
      new Request("http://x", { method: "PUT", body: JSON.stringify({ textModel: "x" }) }),
    );
    expect(res.status).toBe(403);
  });

  it("updates model config for an admin", async () => {
    setSession(ADMIN);
    const res = await configRoute.PUT(
      new Request("http://x", {
        method: "PUT",
        body: JSON.stringify({ textModel: "gpt-x", imageModel: "vision-y", provider: "p", baseUrl: "https://api.example.com" }),
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.gateway.textModel).toBe("gpt-x");
    expect(body.gateway.imageModel).toBe("vision-y");
    expect(body.gateway.provider).toBe("p");
    expect(body.gateway.baseUrl).toBe("https://api.example.com");
  });
});

describe("POST /api/v1/ai/gateway/test", () => {
  it("refuses non-admin callers", async () => {
    setSession(USER);
    const res = await testRoute.POST();
    expect(res.status).toBe(403);
  });

  it("reports the simulated connection for an admin", async () => {
    setSession(ADMIN);
    const res = await testRoute.POST();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.connection.ok).toBe(true);
    expect(body.connection.mode).toBe("simulated");
  });
});
