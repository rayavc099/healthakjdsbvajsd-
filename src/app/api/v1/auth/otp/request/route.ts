import { randomInt } from "node:crypto";
import { desc, eq, gte } from "drizzle-orm";
import { getDb } from "@/data/db";
import { otpChallenges } from "@/data/schema";
import { hashSecret, normalizeIranPhone } from "@/server/auth";
import { sendOtpSms } from "@/server/sms";
import { jsonError, readJsonBody } from "@/server/http";

const OTP_TTL_MS = 5 * 60 * 1000;
const MAX_REQUESTS_PER_10MIN = 3;

export async function POST(request: Request) {
  const body = await readJsonBody<{ phone?: string }>(request);
  const phone = body?.phone ? normalizeIranPhone(body.phone) : null;
  if (!phone) {
    return jsonError("VALIDATION_ERROR", "شماره موبایل معتبر نیست. مثال: ۰۹۱۲۳۴۵۶۷۸۹", 422);
  }
  const db = getDb();
  const since = new Date(Date.now() - 10 * 60 * 1000);
  const recent = await db
    .select()
    .from(otpChallenges)
    .where(eq(otpChallenges.phone, phone))
    .orderBy(desc(otpChallenges.createdAt));
  const recentCount = recent.filter((r) => r.createdAt >= since).length;
  if (recentCount >= MAX_REQUESTS_PER_10MIN) {
    return jsonError("TOO_MANY_REQUESTS", "تعداد درخواست کد زیاد است؛ چند دقیقه دیگر تلاش کن.", 429);
  }

  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await db.insert(otpChallenges).values({
    id: crypto.randomUUID(),
    phone,
    codeHash: hashSecret(`${phone}:${code}`),
    purpose: "login",
    expiresAt: new Date(Date.now() + OTP_TTL_MS),
  });
  try {
    await sendOtpSms(phone, code);
  } catch (e) {
    console.error("[otp] send failed", e);
    return jsonError("SMS_UNAVAILABLE", "ارسال پیامک فعلاً ممکن نیست؛ کمی بعد تلاش کن.", 503);
  }

  const isDevWithoutProvider = !process.env.SMS_PROVIDER_API_KEY && process.env.NODE_ENV !== "production";
  return Response.json({
    ok: true,
    expiresInSec: OTP_TTL_MS / 1000,
    ...(isDevWithoutProvider ? { devCode: code } : {}),
  });
}
