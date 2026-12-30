import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { saveRecording, getRecording } from "@/server/voice-logging-service";
import { MAX_RECORDING_BYTES, ACCEPTED_AUDIO_TYPES } from "@/lib/voice-logging";

/**
 * POST /api/v1/meals/analyze-voice/recording
 *
 * Save the user's voice recording privately. The bytes are stored in the
 * database so the transaction covers the upload together with the analysis.
 *
 * Nothing is logged here — saving is separate from analyzing. The recording
 * is attached to the meal only when the user confirms, in the commit route.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const contentType = request.headers.get("content-type") ?? "";
  let bytes: Uint8Array | null = null;
  let mimeType: string | null = null;
  let transcript: string | null = null;

  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData();
    const file = form.get("audio");
    if (file instanceof File) {
      if (file.size > MAX_RECORDING_BYTES) {
        return jsonError("RECORDING_TOO_LARGE", "حجم ضبط بیش از حد مجاز است.", 422);
      }
      bytes = new Uint8Array(await file.arrayBuffer());
      mimeType = file.type || null;
    }
    transcript = readString(form.get("transcript"));
  } else {
    const body = await request.json().catch(() => null) as {
      audioBase64?: string;
      mimeType?: string;
      transcript?: string;
    } | null;
    if (!body) return jsonError("VALIDATION_ERROR", "بدنه درخواست نامعتبر است.", 422);
    if (body.audioBase64) {
      const decoded = decodeBase64(body.audioBase64);
      if (!decoded) {
        return jsonError("RECORDING_TYPE_NOT_ALLOWED", "ضبط خوانده نشد.", 422);
      }
      bytes = decoded;
      mimeType = body.mimeType ?? null;
    }
    transcript = body.transcript ?? null;
  }

  if (!bytes || bytes.length === 0) {
    return jsonError("VALIDATION_ERROR", "ضبطی برای ذخیره ارسال نشده است.", 422);
  }
  if (!mimeType || !ACCEPTED_AUDIO_TYPES.includes(mimeType as (typeof ACCEPTED_AUDIO_TYPES)[number])) {
    return jsonError("RECORDING_TYPE_NOT_ALLOWED", "این فرمت صوت قابل پذیرش نیست.", 422);
  }

  const result = await saveRecording({
    userId: user.id,
    bytes,
    mimeType,
    transcript,
  });

  if (!result.ok) {
    return jsonError(result.code, result.messageFa, 422, result.details);
  }

  return Response.json({ ok: true, ...result.value }, { status: 201 });
}

function readString(value: FormDataEntryValue | null): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/** Decode a base64 payload — the client may send the recording as a data URL. */
function decodeBase64(value: string): Uint8Array | null {
  const raw = value.includes(",") ? value.slice(value.indexOf(",") + 1) : value;
  try {
    const buffer = Buffer.from(raw, "base64");
    return buffer.length > 0 ? new Uint8Array(buffer) : null;
  } catch {
    return null;
  }
}

/**
 * GET /api/v1/meals/analyze-voice/recording?id=
 *
 * The user's own voice recording — for its owner only. Served as a data URL
 * so the confirm screen can play it back without another upload.
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const url = new URL(request.url);
  const id = url.searchParams.get("id");
  if (!id) return jsonError("VALIDATION_ERROR", "شناسهٔ ضبط نامعتبر است.", 422);

  const recording = await getRecording(user.id, id);
  if (!recording) return jsonError("NOT_FOUND", "ضبط پیدا نشد.", 404);
  if (!ACCEPTED_AUDIO_TYPES.includes(recording.mimeType as (typeof ACCEPTED_AUDIO_TYPES)[number])) {
    return jsonError("RECORDING_TYPE_NOT_ALLOWED", "این ضبط قابل نمایش نیست.", 422);
  }

  const base64 = recording.content.toString("base64");
  return Response.json({
    ok: true,
    id: recording.id,
    mimeType: recording.mimeType,
    byteSize: recording.byteSize,
    transcript: recording.transcript,
    dataUrl: `data:${recording.mimeType};base64,${base64}`,
  });
}
