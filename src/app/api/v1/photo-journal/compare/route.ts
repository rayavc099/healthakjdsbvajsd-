import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { PhotoJournalError, comparePhotoEntries } from "@/server/photo-journal-service";

/**
 * POST /api/v1/photo-journal/compare
 *
 * Side-by-side comparison of 2–4 private entries (metadata only), oldest →
 * newest, so progress reads left to right.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const body = (await request.json().catch(() => null)) as { ids?: string[] } | null;
  if (!body || !Array.isArray(body.ids)) {
    return jsonError("VALIDATION_ERROR", "لیستی از شناسه‌های تصویر الزامی است.", 422);
  }

  try {
    const result = await comparePhotoEntries(user.id, body.ids);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof PhotoJournalError) {
      return jsonError(err.code, err.message, err.status);
    }
    return jsonError("INTERNAL_ERROR", "خطای غیرمنتظر در سرویس ژورنال تصویری.", 500);
  }
}
