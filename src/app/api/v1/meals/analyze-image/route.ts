import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { analyzePhoto, listPhotoDishes } from "@/server/photo-analysis-service";
import { MAX_PHOTO_BYTES } from "@/lib/photo-analysis";

/**
 * POST /api/v1/meals/analyze-image
 *
 * «ثبت با تصویر» (P2-T05) — the photo half of the flow.
 *
 * The photo is validated and stored (private to its owner), and the
 * simulator proposes the dish's components WITH AN UNCERTAINTY RANGE. The
 * proposal is not a meal: nothing is logged until the user confirms the
 * corrected list.
 *
 * Until P4 there is no vision model, so the request says WHICH DISH the
 * photo shows — the quick manual selection that stands in for the model.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const contentType = request.headers.get("content-type") ?? "";
  let bytes: Uint8Array | null = null;
  let recipeId: string | null = null;
  let dishNameFa: string | null = null;
  let portions: number | null = null;

  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData();
    const file = form.get("image");
    if (file instanceof File) {
      if (file.size > MAX_PHOTO_BYTES) {
        return jsonError("PHOTO_TOO_LARGE", "حجم عکس بیش از حد مجاز است.", 422);
      }
      bytes = new Uint8Array(await file.arrayBuffer());
    }
    recipeId = readString(form.get("recipeId"));
    dishNameFa = readString(form.get("dishNameFa"));
    portions = readNumber(form.get("portions"));
  } else {
    const body = await request.json().catch(() => null) as {
      imageBase64?: string;
      mimeType?: string;
      recipeId?: string;
      dishNameFa?: string;
      portions?: number;
    } | null;
    if (!body) return jsonError("VALIDATION_ERROR", "بدنه درخواست نامعتبر است.", 422);
    if (body.imageBase64) {
      const decoded = decodeBase64(body.imageBase64);
      if (!decoded) {
        return jsonError("PHOTO_TYPE_NOT_ALLOWED", "تصویر خوانده نشد.", 422);
      }
      bytes = decoded;
    }
    recipeId = body.recipeId ?? null;
    dishNameFa = body.dishNameFa ?? null;
    portions = typeof body.portions === "number" ? body.portions : null;
  }

  const result = await analyzePhoto({
    userId: user.id,
    bytes,
    mimeType: null,
    recipeId,
    dishNameFa,
    portions,
  });

  if (!result.ok) {
    const status =
      result.code === "PHOTO_DAILY_LIMIT"
        ? 429
        : result.code === "DISH_NOT_FOUND"
          ? 404
          : 422;
    return jsonError(result.code, result.messageFa, status, result.details);
  }

  return Response.json({ ok: true, ...result.value });
}

/**
 * GET /api/v1/meals/analyze-image/dishes?q=
 *
 * The quick manual selection: the dishes the user can pick so the simulator
 * can propose their real components. The user's own foods are in the list
 * too — they may photograph their own dish.
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const url = new URL(request.url);
  const query = url.searchParams.get("q") ?? undefined;
  const dishes = await listPhotoDishes(user.id, query);
  return Response.json({ ok: true, count: dishes.length, items: dishes });
}

function readString(value: FormDataEntryValue | null): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function readNumber(value: FormDataEntryValue | null): number | null {
  if (typeof value !== "string") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Decode a base64 payload — the client may send the photo as a data URL. */
function decodeBase64(value: string): Uint8Array | null {
  const raw = value.includes(",") ? value.slice(value.indexOf(",") + 1) : value;
  try {
    const buffer = Buffer.from(raw, "base64");
    return buffer.length > 0 ? new Uint8Array(buffer) : null;
  } catch {
    return null;
  }
}
