/**
 * Photo journal service (P5-T03) — private body-progress photo journal.
 *
 * Photos belong to the user alone: every read and write is scoped to the
 * authenticated account, so nobody else (or no public endpoint) can see an
 * entry. That auth-scoped access is the "lock": entries are never public,
 * never listed in shared surfaces, and are hard-deleted only by an explicit
 * user action.
 *
 * AI-training use is a separate, explicit consent. An entry is eligible for
 * AI training only when the user opted in on that entry AND the account-level
 * `ai_training` consent is granted. The default is always "not used".
 */

import { and, desc, eq, gte, lt, inArray } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { getDb } from "@/data/db";
import { photoJournalEntries } from "@/data/schema";
import { hasConsent } from "@/server/settings-service";
import { isValidIsoDate } from "@/lib/meal-plan";

/** Allowed upload image types. */
export const PHOTO_ALLOWED_MIMES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;
export type PhotoMime = (typeof PHOTO_ALLOWED_MIMES)[number];

/** Maximum upload size: 8 MB. */
export const PHOTO_MAX_BYTES = 8 * 1024 * 1024;
/** Cap on the side-by-side comparison. */
export const COMPARE_MIN = 2;
export const COMPARE_MAX = 4;

export interface PhotoEntryInput {
  imageMime: string;
  imageBytes: Uint8Array | Buffer;
  caption?: string | null;
  weightKg?: number | null;
  /** YYYY-MM-DD */
  date: string;
  /** Explicit, per-entry opt-in for AI training. Default: no. */
  consentToAiTraining?: boolean;
}

export interface PhotoEntryMeta {
  id: string;
  imageMime: string;
  imageByteSize: number;
  caption: string | null;
  weightKg: number | null;
  date: string;
  aiTrainingConsent: boolean;
  /**
   * Effective AI-training eligibility: the per-entry explicit opt-in AND
   * the account-level `ai_training` consent. Never true by default.
   */
  aiTrainingEligible: boolean;
  createdAt: string;
}

/** Thrown for expected, user-facing failures; mapped to HTTP errors by the route. */
export class PhotoJournalError extends Error {
  constructor(
    public code: string,
    messageFa: string,
    public status: number,
  ) {
    super(messageFa);
  }
}

function toMeta(row: typeof photoJournalEntries.$inferSelect, accountAiTraining: boolean): PhotoEntryMeta {
  return {
    id: row.id,
    imageMime: row.imageMime,
    imageByteSize: row.imageByteSize,
    caption: row.caption,
    weightKg: row.weightKg,
    date: row.date,
    aiTrainingConsent: row.aiTrainingConsent,
    aiTrainingEligible: row.aiTrainingConsent && accountAiTraining,
    createdAt: new Date(row.createdAt).toISOString(),
  };
}

/**
 * Register a new private photo entry.
 *
 * The photo is stored privately (owner-only). The AI-training flag is
 * recorded only from an explicit opt-in, and even then it only counts if
 * the account-level `ai_training` consent exists — the default for every
 * entry is "not used for AI training".
 */
export async function addPhotoEntry(
  userId: string,
  input: PhotoEntryInput,
): Promise<PhotoEntryMeta> {
  if (!PHOTO_ALLOWED_MIMES.includes(input.imageMime as PhotoMime)) {
    throw new PhotoJournalError(
      "VALIDATION_ERROR",
      "نوع تصویر باید JPEG، PNG یا WebP باشد.",
      422,
    );
  }
  const bytes = input.imageBytes;
  if (bytes.byteLength === 0 || bytes.byteLength > PHOTO_MAX_BYTES) {
    throw new PhotoJournalError(
      "VALIDATION_ERROR",
      `اندازه تصویر باید بین ۱ تا ${Math.floor(PHOTO_MAX_BYTES / (1024 * 1024))} مگابایت باشد.`,
      422,
    );
  }
  if (!isValidIsoDate(input.date)) {
    throw new PhotoJournalError(
      "VALIDATION_ERROR",
      "قالب تاریخ باید YYYY-MM-DD باشد.",
      422,
    );
  }
  if (input.weightKg != null && !(input.weightKg > 0 && input.weightKg <= 500)) {
    throw new PhotoJournalError(
      "VALIDATION_ERROR",
      "وزن باید مثبت و حداکثر ۵۰۰ کیلوگرم باشد.",
      422,
    );
  }
  const caption =
    input.caption != null
      ? input.caption.trim().slice(0, 120) || null
      : null;

  const accountAiTraining = await hasConsent(userId, "ai_training");
  // Separate, explicit consent only — and still gated by the account consent.
  const aiTrainingConsent = input.consentToAiTraining === true && accountAiTraining;

  const id = randomUUID();
  await getDb().insert(photoJournalEntries).values({
    id,
    userId,
    imageMime: input.imageMime,
    imageBytes: Buffer.from(bytes),
    imageByteSize: bytes.byteLength,
    caption,
    weightKg: input.weightKg ?? null,
    date: input.date,
    aiTrainingConsent,
  });
  const row = await getDb()
    .select()
    .from(photoJournalEntries)
    .where(and(eq(photoJournalEntries.id, id), eq(photoJournalEntries.userId, userId)))
    .get();
  return toMeta(row!, accountAiTraining);
}

/** List the user's entries (metadata only) within an optional date window. */
export async function listPhotoEntries(
  userId: string,
  opts: { dateFrom?: string; dateTo?: string; limit?: number } = {},
): Promise<PhotoEntryMeta[]> {
  const accountAiTraining = await hasConsent(userId, "ai_training");
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const conds = [eq(photoJournalEntries.userId, userId)];
  if (opts.dateFrom) {
    if (!isValidIsoDate(opts.dateFrom)) {
      throw new PhotoJournalError(
        "VALIDATION_ERROR",
        "قالب تاریخ شروع باید YYYY-MM-DD باشد.",
        422,
      );
    }
    conds.push(gte(photoJournalEntries.date, opts.dateFrom));
  }
  if (opts.dateTo) {
    if (!isValidIsoDate(opts.dateTo)) {
      throw new PhotoJournalError(
        "VALIDATION_ERROR",
        "قالب تاریخ پایان باید YYYY-MM-DD باشد.",
        422,
      );
    }
    conds.push(lt(photoJournalEntries.date, opts.dateTo));
  }
  const rows = await getDb()
    .select()
    .from(photoJournalEntries)
    .where(and(...conds))
    .orderBy(desc(photoJournalEntries.date), desc(photoJournalEntries.createdAt))
    .limit(limit);
  return rows.map((r) => toMeta(r, accountAiTraining));
}

/** Fetch one entry's metadata (owner only). */
export async function getPhotoEntryMeta(
  userId: string,
  id: string,
): Promise<PhotoEntryMeta | null> {
  const accountAiTraining = await hasConsent(userId, "ai_training");
  const row = await getDb()
    .select()
    .from(photoJournalEntries)
    .where(and(eq(photoJournalEntries.id, id), eq(photoJournalEntries.userId, userId)))
    .get();
  return row ? toMeta(row, accountAiTraining) : null;
}

/**
 * Fetch one entry's image bytes for display (owner only). This is the only
 * path that exposes the bytes — the list and compare surfaces only carry
 * metadata, so the photo stays locked to its owner.
 */
export async function getPhotoEntryImage(
  userId: string,
  id: string,
): Promise<{ mime: string; bytes: Buffer } | null> {
  const row = await getDb()
    .select({ imageMime: photoJournalEntries.imageMime, imageBytes: photoJournalEntries.imageBytes })
    .from(photoJournalEntries)
    .where(and(eq(photoJournalEntries.id, id), eq(photoJournalEntries.userId, userId)))
    .get();
  return row ? { mime: row.imageMime, bytes: row.imageBytes } : null;
}

/**
 * Side-by-side comparison of 2–4 of the user's entries (metadata only),
 * ordered oldest → newest so progress reads left to right.
 */
export async function comparePhotoEntries(
  userId: string,
  ids: string[],
): Promise<{ entries: PhotoEntryMeta[] }> {
  if (ids.length < COMPARE_MIN || ids.length > COMPARE_MAX) {
    throw new PhotoJournalError(
      "VALIDATION_ERROR",
      `مقایسه نیازمند ${COMPARE_MIN} تا ${COMPARE_MAX} تصویر است.`,
      422,
    );
  }
  if (new Set(ids).size !== ids.length) {
    throw new PhotoJournalError(
      "VALIDATION_ERROR",
      "هر تصویر در مقایسه تکراری است.",
      422,
    );
  }
  const accountAiTraining = await hasConsent(userId, "ai_training");
  const rows = await getDb()
    .select()
    .from(photoJournalEntries)
    .where(
      and(
        inArray(photoJournalEntries.id, ids),
        eq(photoJournalEntries.userId, userId),
      ),
    )
    .orderBy(photoJournalEntries.date, photoJournalEntries.createdAt);
  const found = rows.map((r) => toMeta(r, accountAiTraining));
  if (found.length !== ids.length) {
    throw new PhotoJournalError(
      "NOT_FOUND",
      "یکی از تصاویر انتخاب‌شده یافت نشد یا شما صاحب آن نیستید.",
      404,
    );
  }
  return { entries: found };
}

/**
 * Permanently delete an entry (owner only). This is a hard delete: the row
 * and its bytes are removed, with no recovery surface.
 */
export async function deletePhotoEntry(
  userId: string,
  id: string,
  opts: { confirmPermanent: boolean },
): Promise<{ deleted: true }> {
  if (!opts.confirmPermanent) {
    throw new PhotoJournalError(
      "VALIDATION_ERROR",
      "حذف دائمی نیازمند تایید صریح است.",
      422,
    );
  }
  const result = await getDb()
    .delete(photoJournalEntries)
    .where(and(eq(photoJournalEntries.id, id), eq(photoJournalEntries.userId, userId)))
    .returning({ id: photoJournalEntries.id });
  if (result.length === 0) {
    throw new PhotoJournalError(
      "NOT_FOUND",
      "تصویر یافت نشد یا شما صاحب آن نیستید.",
      404,
    );
  }
  return { deleted: true };
}
