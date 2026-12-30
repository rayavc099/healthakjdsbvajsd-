import { getDb } from "@/data/db";
import { users } from "@/data/schema";
import { hashPassword, isValidEmail, setSessionCookie } from "@/server/auth";
import { findUserByEmail, isOnboardingRequired, toPublicUser } from "@/server/user-service";
import { jsonError, readJsonBody } from "@/server/http";

export async function POST(request: Request) {
  const body = await readJsonBody<{ email?: string; password?: string; displayName?: string }>(request);
  const email = body?.email?.trim().toLowerCase();
  const password = body?.password ?? "";
  if (!email || !isValidEmail(email) || password.length < 8) {
    return jsonError("VALIDATION_ERROR", "ایمیل معتبر و رمز عبور حداقل ۸ کاراکتر لازم است.", 422);
  }
  const existing = await findUserByEmail(email);
  if (existing) return jsonError("EMAIL_TAKEN", "با این ایمیل قبلاً ثبت‌نام شده است؛ وارد شو.", 409);

  const db = getDb();
  const [created] = await db
    .insert(users)
    .values({
      id: crypto.randomUUID(),
      email,
      passwordHash: await hashPassword(password),
      displayName: body?.displayName?.trim() || null,
      status: "active",
    })
    .returning();
  await setSessionCookie(created.id);
  return Response.json(
    { ok: true, onboardingRequired: await isOnboardingRequired(created.id), user: toPublicUser(created) },
    { status: 201 },
  );
}
