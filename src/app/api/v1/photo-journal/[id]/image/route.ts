import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getPhotoEntryImage } from "@/server/photo-journal-service";

/**
 * GET /api/v1/photo-journal/[id]/image
 *
 * Serves the entry's image bytes — the ONLY surface that exposes them.
 * Private and locked: owner-only, no-store.
 */
type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const { id } = await params;
  const image = await getPhotoEntryImage(user.id, id);
  if (!image) {
    return jsonError("NOT_FOUND", "تصویر یافت نشد یا شما صاحب آن نیستید.", 404);
  }
  return new NextResponse(new Uint8Array(image.bytes), {
    status: 200,
    headers: {
      "content-type": image.mime,
      "content-length": String(image.bytes.byteLength),
      "cache-control": "private, max-age=0, no-store",
    },
  });
}
