import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import {
  PhotoJournalError,
  deletePhotoEntry,
  getPhotoEntryMeta,
} from "@/server/photo-journal-service";

/**
 * GET /api/v1/photo-journal/[id] — one private entry's metadata (owner only).
 * DELETE /api/v1/photo-journal/[id] — permanent deletion (explicit confirm).
 */

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const { id } = await params;
  const entry = await getPhotoEntryMeta(user.id, id);
  if (!entry) {
    return jsonError("NOT_FOUND", "تصویر یافت نشد یا شما صاحب آن نیستید.", 404);
  }
  return NextResponse.json({ ok: true, entry });
}

export async function DELETE(request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const { id } = await params;
  const body = (await request.json().catch(() => null)) as {
    confirmPermanent?: boolean;
  } | null;

  try {
    const result = await deletePhotoEntry(user.id, id, {
      confirmPermanent: body?.confirmPermanent === true,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof PhotoJournalError) {
      return jsonError(err.code, err.message, err.status);
    }
    return jsonError("INTERNAL_ERROR", "خطای غیرمنتظر در سرویس ژورنال تصویری.", 500);
  }
}
