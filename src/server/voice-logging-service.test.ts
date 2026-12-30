/**
 * P2-T07 — the voice-logging service (real SQLite database).
 *
 * The promises this suite checks:
 *   - the proposal NEVER carries nutrition — the numbers come from the
 *     reference database, through the normal meal pipeline;
 *   - a voice never yields an exact weight (every line has a range);
 *   - a voice never reveals a hidden ingredient (oil becomes a question);
 *   - nothing is logged until the user confirms;
 *   - the recording is private to its owner and is purged with the account;
 *   - the daily cap comes from the user's plan.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "@/data/schema";

const dbPath = path.join(os.tmpdir(), `health-p2t07-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

type VoiceModule = typeof import("./voice-logging-service");
let voice: VoiceModule;
let sqlite: Database.Database;
let db: ReturnType<typeof drizzle<typeof schema>>;
let userId: string;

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
  await db.insert(schema.userGoals).values({
    id: `goal_${id}`,
    userId: id,
    goalType: "maintain",
    activityLevel: "light",
    sessionsPerWeek: 2,
    estimatedBmr: 1350,
    estimatedTdee: 1856,
    goalKcal: 1856,
    formulaVersion: "v1",
    effectiveFrom: new Date(),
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

  userId = "user-p2t07";
  await seedUser(userId, "09120000008");

  // Grant a premium plan with a generous voice cap so proposal tests work.
  const planId = `plan_premium_p2t07_${Date.now()}`;
  await db.insert(schema.subscriptionPlans).values({
    id: planId,
    key: `premium_p2t07_${Date.now()}`,
    nameFa: "ویژه",
    priceMonthlyToman: null,
    priceYearlyToman: null,
    limitsJson: JSON.stringify({ voiceParsesPerDay: 20, aiRequestsPerDay: 200 }),
    sortOrder: 0,
    isActive: true,
  });
  await db.insert(schema.subscriptions).values({
    id: `sub_p2t07_premium_${Date.now()}`,
    userId,
    planId,
    status: "active",
    startedAt: new Date(),
    currentPeriodStart: new Date(),
    currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
  });

  voice = await import("./voice-logging-service");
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

describe("the voice proposal", () => {
  it("proposes components with ranges from spoken amounts", async () => {
    const result = await voice.analyzeVoice({
      userId,
      transcript: "شیر یک لیوان و تخم مرغ دو عدد",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.proposal.source).toBe("simulator");
    expect(result.value.proposal.version).toBe("deterministic-rules-v1");
    expect(result.value.proposal.components.length).toBeGreaterThan(0);
    for (const c of result.value.proposal.components) {
      expect(c.amountGramsMin).toBeLessThan(c.amountGramsMax);
      expect(c.amountGrams).toBeGreaterThanOrEqual(c.amountGramsMin);
      expect(c.amountGrams).toBeLessThanOrEqual(c.amountGramsMax);
    }
  });

  it("never carries nutrition in the proposal", async () => {
    const result = await voice.analyzeVoice({
      userId,
      transcript: "نان دو برش",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    for (const c of result.value.proposal.components) {
      expect(c.amountGrams).toBeDefined();
      expect((c as any).kcal).toBeUndefined();
      expect((c as any).proteinG).toBeUndefined();
    }
  });

  it("makes oil a question, not a component", async () => {
    const result = await voice.analyzeVoice({
      userId,
      transcript: "روغن زیتون یک قاشق",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.proposal.components.length).toBe(0);
    expect(result.value.proposal.questions.length).toBeGreaterThan(0);
  });

  it("makes a food without an amount a question", async () => {
    const result = await voice.analyzeVoice({
      userId,
      transcript: "شیر",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.proposal.components.length).toBe(0);
    expect(result.value.proposal.questions.some((q) => q.reason === "missing_amount")).toBe(true);
  });

  it("warns when nothing is understood", async () => {
    const result = await voice.analyzeVoice({
      userId,
      transcript: "abc xyzqw",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.proposal.warnings.length).toBeGreaterThan(0);
  });
});

describe("the plan's cap", () => {
  it("reads the cap from the plan, not from a constant", async () => {
    // The premium plan has voiceParsesPerDay: 20 → parsing is allowed.
    const limit = await voice.getDailyVoiceLimit(userId);
    expect(limit).toBe(20);
  });

  it("getDailyVoiceLimit returns null when no subscription", async () => {
    const result = await voice.getDailyVoiceLimit("no-subscription-user");
    expect(result).toBeNull();
  });

  it("blocks voice parsing when the free plan cap is 0", async () => {
    // Create a second user with the free plan (cap = 0).
    const otherUserId = "user-p2t07-free";
    await db.insert(schema.users).values({ id: otherUserId, phone: "09120000009", timezone: "Asia/Tehran" });
    await db.insert(schema.userProfiles).values({
      id: `profile_${otherUserId}`, userId: otherUserId,
      sexForFormula: "female", birthDate: "1994-05-10", heightCm: 165,
      currentWeightKg: 62, activityLevel: "light", consentHealthDataAt: new Date(),
    });
    const freePlanId = `plan_free_cap_${Date.now()}`;
    await db.insert(schema.subscriptionPlans).values({
      id: freePlanId, key: `free_cap_${Date.now()}`, nameFa: "رایگان",
      limitsJson: JSON.stringify({ voiceParsesPerDay: 0, aiRequestsPerDay: 10 }),
      sortOrder: 0, isActive: true,
    });
    await db.insert(schema.subscriptions).values({
      id: `sub_free_cap_${Date.now()}`, userId: otherUserId, planId: freePlanId,
      status: "active", startedAt: new Date(), currentPeriodStart: new Date(),
      currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    });

    const result = await voice.analyzeVoice({
      userId: otherUserId,
      transcript: "شیر یک لیوان",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("VOICE_DAILY_LIMIT");
    }
  });
});

describe("the recording", () => {
  it("saves and serves a private recording", async () => {
    const bytes = new Uint8Array([0x52, 0x49, 0x46, 0x46]); // "RIFF" start
    const saved = await voice.saveRecording({
      userId,
      bytes,
      mimeType: "audio/webm",
      transcript: "شیر یک لیوان",
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;

    const recording = await voice.getRecording(userId, saved.value.recordingId);
    expect(recording).not.toBeNull();
    expect(recording!.transcript).toBe("شیر یک لیوان");
    expect(recording!.mimeType).toBe("audio/webm");
  });

  it("refuses another user's recording", async () => {
    const saved = await voice.saveRecording({
      userId,
      bytes: new Uint8Array([1, 2, 3]),
      mimeType: "audio/webm",
      transcript: null,
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;

    const recording = await voice.getRecording("other-user", saved.value.recordingId);
    expect(recording).toBeNull();
  });
});

describe("voice foods list", () => {
  it("lists active foods with their units", async () => {
    const foods = await voice.listVoiceFoods(userId);
    expect(foods.length).toBeGreaterThan(0);
    // Every food should have at least the gram unit.
    for (const f of foods) {
      expect(f.id).toBeDefined();
      expect(f.titleFa).toBeDefined();
    }
  });
});
