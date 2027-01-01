import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { PhotoJournalError, addPhotoEntry, listPhotoEntries } from "@/server/photo-journal-service";

/**
 * Private body-progress photo journal (P5-T03).
 *
 * - POST   /api/v1/photo-journal        register a private, locked entry
 * - GET    /api/v1/photo-journal        list entries (metadata only)
 * - GET    /api/v1/photo-journal/[id]   one entry's metadata (owner only)
 * - GET    /api/v1/photo-journal/[id]/image   one entry's bytes (owner only)
 * - POST   /api/v1/photo-journal/compare    side-by-side comparison (2–4)
 * - DELETE /api/v1/photo-journal/[id]   permanent deletion (explicit confirm)
 *
 * Photos are private: every route is scoped to the authenticated owner, and
 * the list/compare surfaces only carry metadata — the bytes are reachable
 * only through the owner-only image route. AI-training use requires a
 * separate explicit opt-in on the entry AND the account-level consent;
 * the default is "not used for AI training".
 */

function mapError(err: unknown) {
  if (err instanceof PhotoJournalError) {
    return jsonError(err.code, err.message, err.status);
  }
  return jsonError("INTERNAL_ERROR", "خطای غیرمنتظر در سرویس ژورنال تصویری.", 500);
}

function readString(v: FormDataEntryValue | null): string | null {
  return typeof v === "string" ? v : null;
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const contentType = request.headers.get("content-type") ?? "";
  let imageMime: string | null = null;
  let imageBytes: Uint8Array | null = null;
  let caption: string | null = null;
  let weightKg: number | null = null;
  let date: string | null = null;
  let consentToAiTraining = false;

  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData();
    const file = form.get("image");
    if (file instanceof File) {
      imageMime = file.type || null;
      imageBytes = new Uint8Array(await file.arrayBuffer());
    }
    caption = readString(form.get("caption"));
    const weight = form.get("weightKg");
    weightKg = typeof weight === "string" && weight.trim() ? Number(weight) : null;
    date = readString(form.get("date"));
    const consent = form.get("consentToAiTraining");
    consentToAiTraining = consent === "true" || consent === "on";
  } else {
    const body = (await request.json().catch(() => null)) as {
      imageBase64?: string;
      imageMime?: string;
      caption?: string | null;
      weightKg?: number | null;
      date?: string;
      consentToAiTraining?: boolean;
    } | null;
    if (!body) return jsonError("VALIDATION_ERROR", "بدنه درخواست نامعتبر است.", 422);
    if (body.imageBase64) {
      const decoded = decodeBase64(body.imageBase64);
      if (!decoded) {
        return jsonError("PHOTO_TYPE_NOT_ALLOWED", "تصویر خوانده نشد.", 422);
      }
      imageBytes = decoded;
      imageMime = body.imageMime ?? null;
    }
    caption = body.caption ?? null;
    weightKg =
      typeof body.weightKg === "number" ? body.weightKg : null;
    date = body.date ?? null;
    consentToAiTraining = body.consentToAiTraining === true;
  }

  if (!imageBytes || !imageMime || !date) {
    return jsonError("VALIDATION_ERROR", "تصویر و تاریخ الزامی هستند.", 422);
  }

  try {
    const entry = await addPhotoEntry(user.id, {
      imageMime,
      imageBytes,
      caption,
      weightKg,
      date,
      consentToAiTraining,
    });
    return NextResponse.json({ ok: true, entry }, { status: 201 });
  } catch (err) {
    return mapError(err);
  }
}

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const url = new URL(request.url);
  const dateFrom = url.searchParams.get("dateFrom");
  const dateTo = url.searchParams.get("dateTo");
  const limitRaw = url.searchParams.get("limit");
  const limit = limitRaw ? Number(limitRaw) : undefined;

  try {
    const entries = await listPhotoEntries(user.id, {
      dateFrom: dateFrom ?? undefined,
      dateTo: dateTo ?? undefined,
      limit,
    });
    return NextResponse.json({ ok: true, entries });
  } catch (err) {
    return mapError(err);
  }
}

function decodeBase64(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}
