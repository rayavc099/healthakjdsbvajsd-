/**
 * P5-T03 — the /api/v1/photo-journal HTTP routes (real SQLite, real handler).
 * Sessions are real signed tokens; only the cookie jar is mocked.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "@/data/schema";
import { createSessionToken, SESSION_COOKIE } from "@/server/auth";

const dbPath = path.join(os.tmpdir(), `health-p5t03-routes-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

const USER = "user_p5t03_routes";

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

type JournalRoute = typeof import("@/app/api/v1/photo-journal/route");
type EntryRoute = typeof import("@/app/api/v1/photo-journal/[id]/route");
type EntryImageRoute = typeof import("@/app/api/v1/photo-journal/[id]/image/route");
type CompareRoute = typeof import("@/app/api/v1/photo-journal/compare/route");

let route: JournalRoute;
let entryRoute: EntryRoute;
let imageRoute: EntryImageRoute;
let compareRoute: CompareRoute;
let sqlite: Database.Database;

function pngBytes(n = 48): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = (i * 7) % 256;
  return out;
}

function base64Of(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

function withSession(req: Request): Request {
  req.headers.set("cookie", `${SESSION_COOKIE}=${createSessionToken(USER)}`);
  return req;
}

beforeAll(async () => {
  delete (globalThis as unknown as { __db?: unknown }).__db;
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  migrate(drizzle(sqlite, { schema }), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  const db = drizzle(sqlite, { schema });
  await db.insert(schema.users).values([{ id: USER, timezone: "Asia/Tehran", locale: "fa" }]);
  await db.insert(schema.userProfiles).values({
    id: "profile_p5t03_routes",
    userId: USER,
    sexForFormula: "male",
    birthDate: "1995-04-12",
    heightCm: 175,
    currentWeightKg: 75,
    activityLevel: "light",
    consentHealthDataAt: new Date(),
  });

  route = await import("@/app/api/v1/photo-journal/route");
  entryRoute = await import("@/app/api/v1/photo-journal/[id]/route");
  imageRoute = await import("@/app/api/v1/photo-journal/[id]/image/route");
  compareRoute = await import("@/app/api/v1/photo-journal/compare/route");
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

async function createEntry(
  overrides: { date?: string; caption?: string; weightKg?: number; consentToAiTraining?: boolean } = {},
): Promise<{ id: string; aiTrainingConsent: boolean }> {
  const res = await route.POST(
    withSession(
      new Request("http://localhost/api/v1/photo-journal", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          imageBase64: base64Of(pngBytes()),
          imageMime: "image/png",
          date: overrides.date ?? "2026-12-27",
          ...overrides,
        }),
      }),
    ),
  );
  expect(res.status).toBe(201);
  const body = await res.json();
  return { id: body.entry.id, aiTrainingConsent: body.entry.aiTrainingConsent };
}

describe("photo journal routes (P5-T03)", () => {
  it("requires a session on every surface", async () => {
    expect((await route.GET(new Request("http://localhost/api/v1/photo-journal"))).status).toBe(401);
    expect(
      (await route.POST(new Request("http://localhost/api/v1/photo-journal", { method: "POST" }))).status,
    ).toBe(401);
    expect(
      (await entryRoute.GET(new Request("http://localhost/api/v1/photo-journal/x"), { params: Promise.resolve({ id: "x" }) })).status,
    ).toBe(401);
    expect(
      (await entryRoute.DELETE(new Request("http://localhost/api/v1/photo-journal/x", { method: "DELETE" }), { params: Promise.resolve({ id: "x" }) })).status,
    ).toBe(401);
    expect(
      (await imageRoute.GET(new Request("http://localhost/api/v1/photo-journal/x/image"), { params: Promise.resolve({ id: "x" }) })).status,
    ).toBe(401);
    expect(
      (await compareRoute.POST(new Request("http://localhost/api/v1/photo-journal/compare", { method: "POST" }))).status,
    ).toBe(401);
  });

  it("registers via multipart and JSON, lists, fetches and deletes", async () => {
    cookieJar.set(SESSION_COOKIE, createSessionToken(USER));

    // multipart registration
    const form = new FormData();
    form.set("image", new File([Buffer.from(pngBytes(16))], "progress.png", { type: "image/png" }));
    form.set("caption", "روز اول");
    form.set("weightKg", "74.2");
    form.set("date", "2026-12-27");
    const mp = await route.POST(
      new Request("http://localhost/api/v1/photo-journal", {
        method: "POST",
        body: form,
      }),
    );
    expect(mp.status).toBe(201);
    const mpBody = await mp.json();
    expect(mpBody.entry.caption).toBe("روز اول");
    expect(mpBody.entry.weightKg).toBe(74.2);
    expect(mpBody.entry.aiTrainingConsent).toBe(false);

    // JSON registration (default consent = no AI training)
    const a = await createEntry({ date: "2026-12-01", weightKg: 76 });
    const b = await createEntry({ date: "2026-12-20" });

    // list, newest first
    const list = await route.GET(
      new Request("http://localhost/api/v1/photo-journal"),
    );
    expect(list.status).toBe(200);
    const listBody = await list.json();
    expect(listBody.entries).toHaveLength(3);
    expect(listBody.entries[0].date).toBe("2026-12-27");

    // single entry
    const meta = await entryRoute.GET(new Request(`http://localhost/api/v1/photo-journal/${a.id}`), { params: Promise.resolve({ id: a.id }) });
    expect(meta.status).toBe(200);
    expect((await meta.json()).entry.id).toBe(a.id);

    // owner-only bytes
    const img = await imageRoute.GET(new Request(`http://localhost/api/v1/photo-journal/${a.id}/image`), { params: Promise.resolve({ id: a.id }) });
    expect(img.status).toBe(200);
    expect(img.headers.get("content-type")).toBe("image/png");
    expect(img.headers.get("cache-control")).toBe("private, max-age=0, no-store");

    const missing = await entryRoute.GET(new Request("http://localhost/api/v1/photo-journal/nope"), { params: Promise.resolve({ id: "nope" }) });
    expect(missing.status).toBe(404);

    // permanent deletion requires explicit confirm
    const noConfirm = await entryRoute.DELETE(
      withSession(new Request("http://localhost/api/v1/photo-journal/x", { method: "DELETE" })),
      { params: Promise.resolve({ id: b.id }) },
    );
    // authenticated but no explicit confirm — rejected
    expect(noConfirm.status).toBe(422);

    const del = await entryRoute.DELETE(
      new Request("http://localhost/api/v1/photo-journal/x", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmPermanent: true }),
      }),
      { params: Promise.resolve({ id: b.id }) },
    );
    expect(del.status).toBe(200);
    expect(await del.json()).toEqual({ ok: true, deleted: true });

    const after = await route.GET(new Request("http://localhost/api/v1/photo-journal"));
    expect((await after.json()).entries).toHaveLength(2);
  });

  it("validates input and side-by-side comparison", async () => {
    cookieJar.set(SESSION_COOKIE, createSessionToken(USER));

    const a = await createEntry({ date: "2026-12-01" });
    const b = await createEntry({ date: "2026-12-20" });
    const c = await createEntry({ date: "2026-12-10" });

    const badMime = await route.POST(
      withSession(
        new Request("http://localhost/api/v1/photo-journal", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ imageBase64: base64Of(pngBytes()), imageMime: "text/plain", date: "2026-12-27" }),
        }),
      ),
    );
    expect(badMime.status).toBe(422);

    const badDate = await route.POST(
      withSession(
        new Request("http://localhost/api/v1/photo-journal", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ imageBase64: base64Of(pngBytes()), imageMime: "image/png", date: "bad" }),
        }),
      ),
    );
    expect(badDate.status).toBe(422);

    const compare = await compareRoute.POST(
      withSession(
        new Request("http://localhost/api/v1/photo-journal/compare", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ids: [b.id, a.id, c.id] }),
        }),
      ),
    );
    expect(compare.status).toBe(200);
    const { entries } = await compare.json();
    expect(entries.map((e: { id: string }) => e.id)).toEqual([a.id, c.id, b.id]);

    const tooFew = await compareRoute.POST(
      withSession(
        new Request("http://localhost/api/v1/photo-journal/compare", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ids: [a.id] }),
        }),
      ),
    );
    expect(tooFew.status).toBe(422);

    const foreign = await compareRoute.POST(
      withSession(
        new Request("http://localhost/api/v1/photo-journal/compare", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ids: [a.id, "not-mine"] }),
        }),
      ),
    );
    expect(foreign.status).toBe(404);
  });

  it("defaults AI training to no and gates eligibility on account consent", async () => {
    cookieJar.set(SESSION_COOKIE, createSessionToken(USER));

    const plain = await createEntry();
    expect(plain.aiTrainingConsent).toBe(false);

    const opted = await createEntry({ consentToAiTraining: true });
    // account consent not granted → flag stays off
    expect(opted.aiTrainingConsent).toBe(false);

    const db = drizzle(sqlite, { schema });
    await db.insert(schema.userConsents).values({
      id: "consent_p5t03_ai_training",
      userId: USER,
      consentKey: "ai_training",
      granted: true,
      grantedAt: new Date(),
    });
    const withConsent = await createEntry({ consentToAiTraining: true });
    expect(withConsent.aiTrainingConsent).toBe(true);

    const meta = await entryRoute.GET(new Request(`http://localhost/api/v1/photo-journal/${withConsent.id}`), { params: Promise.resolve({ id: withConsent.id }) });
    expect((await meta.json()).entry.aiTrainingEligible).toBe(true);
  });
});
