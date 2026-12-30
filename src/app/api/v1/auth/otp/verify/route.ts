import { desc, eq } from "drizzle-orm";
import { getDb } from "@/data/db";
import { otpChallenges } from "@/data/schema";
import { hashSecret, normalizeIranPhone, setSessionCookie } from "@/server/auth";
import { getOrCreateUserByPhone, isOnboardingRequired, toPublicUser } from "@/server/user-service";
import { jsonError, readJsonBody } from "@/server/http";

const MAX_ATTEMPTS = 5;

export async function POST(request: Request) {
  const body = await readJsonBody<{ phone?: string; code?: string }>(request);
  const phone = body?.phone ? normalizeIranPhone(body.phone) : null;
  const code = body?.code?.trim();
  if (!phone || !code) {
    return jsonError("VALIDATION_ERROR", "شماره موبایل و کد لازم است.", 422);
  }
  const db = getDb();
  const [challenge] = await db
    .select()
    .from(otpChallenges)
    .where(eq(otpChallenges.phone, phone))
    .orderBy(desc(otpChallenges.createdAt))
    .limit(1);

  const invalid = () => jsonError("INVALID_CODE", "کد واردشده درست نیست یا منقضی شده است.", 401);
  if (!challenge || challenge.consumedAt || challenge.expiresAt < new Date()) return invalid();
  if (challenge.attempts >= MAX_ATTEMPTS) return invalid();

  if (hashSecret(`${phone}:${code}`) !== challenge.codeHash) {
    await db
      .update(otpChallenges)
      .set({ attempts: challenge.attempts + 1 })
      .where(eq(otpChallenges.id, challenge.id));
    return invalid();
  }

  await db
    .update(otpChallenges)
    .set({ consumedAt: new Date(), attempts: challenge.attempts + 1 })
    .where(eq(otpChallenges.id, challenge.id));

  const user = await getOrCreateUserByPhone(phone);
  await setSessionCookie(user.id);
  return Response.json({
    ok: true,
    onboardingRequired: await isOnboardingRequired(user.id),
    user: toPublicUser(user),
  });
}
