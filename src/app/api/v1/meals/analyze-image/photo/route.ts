import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getPhoto } from "@/server/photo-analysis-service";
import { ACCEPTED_PHOTO_TYPES } from "@/lib/photo-analysis";

/**
 * GET /api/v1/meals/analyze-image/photo?id=
 *
 * The user's own photo — for its owner only. It is served as a data URL so
 * the confirm screen can show it without another upload.
 *
 * The photo is private health data: another user's id gives 404.
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const url = new URL(request.url);
  const id = url.searchParams.get("id");
  if (!id) return jsonError("VALIDATION_ERROR", "شناسهٔ عکس نامعتبر است.", 422);

  const photo = await getPhoto(user.id, id);
  if (!photo) return jsonError("NOT_FOUND", "عکس پیدا نشد.", 404);
  if (!ACCEPTED_PHOTO_TYPES.includes(photo.mimeType as (typeof ACCEPTED_PHOTO_TYPES)[number])) {
    return jsonError("PHOTO_TYPE_NOT_ALLOWED", "این عکس قابل نمایش نیست.", 422);
  }

  const base64 = photo.content.toString("base64");
  return Response.json({
    ok: true,
    id: photo.id,
    mimeType: photo.mimeType,
    byteSize: photo.byteSize,
    dataUrl: `data:${photo.mimeType};base64,${base64}`,
  });
}
