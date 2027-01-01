/**
 * P5-T03 — photo journal service tests (real SQLite).
 *
 * Covers: private storage, locked owner-only access, side-by-side compare,
 * permanent deletion, and the separate AI-training consent with its
 * "no use by default" default.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "@/data/schema";
import {
  addPhotoEntry,
  comparePhotoEntries,
  deletePhotoEntry,
  getPhotoEntryImage,
  getPhotoEntryMeta,
  listPhotoEntries,
} from "@/server/photo-journal-service";


const dbPath = path.join(os.tmpdir(), `health-p5t03-service-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

let sqlite: Database.Database;
let userId: string;
let otherUser: string;

beforeAll(async () => {
  delete (globalThis as unknown as { __db?: unknown }).__db;
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  migrate(drizzle(sqlite, { schema }), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  const db = drizzle(sqlite, { schema });
  userId = "user_p5t03_service";
  otherUser = "user_p5t03_other";
  await db.insert(schema.users).values([
    { id: userId, timezone: "Asia/Tehran", locale: "fa" },
    { id: otherUser, timezone: "Asia/Tehran", locale: "fa" },
  ]);
  await db.insert(schema.userProfiles).values([
    { id: "profile_p5t03_service", userId, sexForFormula: "female", birthDate: "1995-04-12", heightCm: 168, currentWeightKg: 65, activityLevel: "light", consentHealthDataAt: new Date() },
    { id: "profile_p5t03_other", userId: otherUser, sexForFormula: "male", birthDate: "1990-01-01", heightCm: 180, currentWeightKg: 80, activityLevel: "light", consentHealthDataAt: new Date() },
  ]);
});

beforeEach(async () => {
  const db = drizzle(sqlite, { schema });
  await db.delete(schema.photoJournalEntries);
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

function makeBytes(n = 32): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = i % 256;
  return out;
}

async function setConsent(key: string, granted: boolean, forUser = userId) {
  const db = drizzle(sqlite, { schema });
  const now = new Date();
  const existing = await db
    .select()
    .from(schema.userConsents)
    .where(
      and(eq(schema.userConsents.userId, forUser), eq(schema.userConsents.consentKey, key)),
    );
  if (existing.length > 0) {
    await db
      .update(schema.userConsents)
      .set({ granted, grantedAt: granted ? now : null, revokedAt: granted ? null : now })
      .where(
      and(eq(schema.userConsents.userId, forUser), eq(schema.userConsents.consentKey, key)),
    );
  } else {
    await db
      .insert(schema.userConsents)
      .values({ id: `consent_${forUser}_${key}`, userId: forUser, consentKey: key, granted, grantedAt: granted ? now : null, revokedAt: granted ? null : now });
  }
}

describe("photo journal service (P5-T03)", () => {
  it("stores a private entry with explicit consent defaulting to no AI training", async () => {
    const entry = await addPhotoEntry(userId, {
      imageMime: "image/jpeg",
      imageBytes: makeBytes(),
      caption: "پیش‌روی هفته",
      weightKg: 64.5,
      date: "2026-12-27",
      // no consentToAiTraining at all
    });
    expect(entry.imageMime).toBe("image/jpeg");
    expect(entry.imageByteSize).toBe(32);
    expect(entry.caption).toBe("پیش‌روی هفته");
    expect(entry.weightKg).toBe(64.5);
    expect(entry.aiTrainingConsent).toBe(false);
    expect(entry.aiTrainingEligible).toBe(false);

    const meta = await getPhotoEntryMeta(userId, entry.id);
    expect(meta?.id).toBe(entry.id);
    const image = await getPhotoEntryImage(userId, entry.id);
    expect(image?.bytes.byteLength).toBe(32);
  });

  it("keeps photos private: other users cannot read them", async () => {
    const entry = await addPhotoEntry(userId, {
      imageMime: "image/png",
      imageBytes: makeBytes(),
      date: "2026-12-27",
    });
    expect(await getPhotoEntryMeta(otherUser, entry.id)).toBeNull();
    expect(await getPhotoEntryImage(otherUser, entry.id)).toBeNull();

    const otherList = await listPhotoEntries(otherUser);
    expect(otherList).toHaveLength(0);

    await expect(
      deletePhotoEntry(otherUser, entry.id, { confirmPermanent: true }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("rejects invalid mime, oversized bytes, bad date and bad weight", async () => {
    await expect(
      addPhotoEntry(userId, { imageMime: "text/plain", imageBytes: makeBytes(), date: "2026-12-27" }),
    ).rejects.toMatchObject({ status: 422 });
    await expect(
      addPhotoEntry(userId, { imageMime: "image/jpeg", imageBytes: makeBytes(0), date: "2026-12-27" }),
    ).rejects.toMatchObject({ status: 422 });
    await expect(
      addPhotoEntry(userId, { imageMime: "image/jpeg", imageBytes: makeBytes(), date: "nope" }),
    ).rejects.toMatchObject({ status: 422 });
    await expect(
      addPhotoEntry(userId, { imageMime: "image/jpeg", imageBytes: makeBytes(), date: "2026-12-27", weightKg: -3 }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it("AI-training eligibility requires the explicit per-entry opt-in AND the account consent", async () => {
    // Entry-level opt-in without the account consent → still not eligible.
    await setConsent("ai_training", false);
    const noAccount = await addPhotoEntry(userId, {
      imageMime: "image/jpeg",
      imageBytes: makeBytes(),
      date: "2026-12-27",
      consentToAiTraining: true,
    });
    expect(noAccount.aiTrainingConsent).toBe(false);
    expect(noAccount.aiTrainingEligible).toBe(false);

    // Both granted → eligible.
    await setConsent("ai_training", true);
    const both = await addPhotoEntry(userId, {
      imageMime: "image/jpeg",
      imageBytes: makeBytes(),
      date: "2026-12-28",
      consentToAiTraining: true,
    });
    expect(both.aiTrainingConsent).toBe(true);
    expect(both.aiTrainingEligible).toBe(true);

    // Account consent granted, but no explicit per-entry opt-in → not eligible.
    const implicit = await addPhotoEntry(userId, {
      imageMime: "image/jpeg",
      imageBytes: makeBytes(),
      date: "2026-12-29",
    });
    expect(implicit.aiTrainingConsent).toBe(false);
    expect(implicit.aiTrainingEligible).toBe(false);
  });

  it("lists entries in a date window, newest first", async () => {
    await addPhotoEntry(userId, { imageMime: "image/jpeg", imageBytes: makeBytes(), date: "2026-12-01" });
    await addPhotoEntry(userId, { imageMime: "image/jpeg", imageBytes: makeBytes(), date: "2026-12-20" });
    await addPhotoEntry(userId, { imageMime: "image/jpeg", imageBytes: makeBytes(), date: "2026-11-15" });

    const all = await listPhotoEntries(userId);
    expect(all.map((e) => e.date)).toEqual(["2026-12-20", "2026-12-01", "2026-11-15"]);

    const windowed = await listPhotoEntries(userId, { dateFrom: "2026-12-01", dateTo: "2026-12-31" });
    expect(windowed.map((e) => e.date)).toEqual(["2026-12-20", "2026-12-01"]);

    await expect(
      listPhotoEntries(userId, { dateFrom: "bad" }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it("compares 2–4 entries side by side, oldest first", async () => {
    const a = await addPhotoEntry(userId, { imageMime: "image/jpeg", imageBytes: makeBytes(), date: "2026-12-01", weightKg: 70 });
    const b = await addPhotoEntry(userId, { imageMime: "image/jpeg", imageBytes: makeBytes(), date: "2026-12-20", weightKg: 68 });
    const c = await addPhotoEntry(userId, { imageMime: "image/jpeg", imageBytes: makeBytes(), date: "2026-12-10" });

    const { entries } = await comparePhotoEntries(userId, [b.id, c.id, a.id]);
    expect(entries.map((e) => e.id)).toEqual([a.id, c.id, b.id]);
    expect(entries.map((e) => e.weightKg)).toEqual([70, null, 68]);

    await expect(comparePhotoEntries(userId, [a.id])).rejects.toMatchObject({ status: 422 });
    await expect(comparePhotoEntries(userId, [a.id, b.id, c.id, a.id])).rejects.toMatchObject({ status: 422 });
    await expect(
      comparePhotoEntries(userId, [a.id, "missing-id"]),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("deletes permanently only with explicit confirmation and only the owner's", async () => {
    const entry = await addPhotoEntry(userId, { imageMime: "image/jpeg", imageBytes: makeBytes(), date: "2026-12-27" });

    await expect(
      deletePhotoEntry(userId, entry.id, { confirmPermanent: false }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    expect(await getPhotoEntryMeta(userId, entry.id)).not.toBeNull();

    const result = await deletePhotoEntry(userId, entry.id, { confirmPermanent: true });
    expect(result).toEqual({ deleted: true });
    expect(await getPhotoEntryMeta(userId, entry.id)).toBeNull();
    expect(await getPhotoEntryImage(userId, entry.id)).toBeNull();
    expect(await listPhotoEntries(userId)).toHaveLength(0);
  });
});

