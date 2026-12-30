import { hashPassword, isValidEmail, setSessionCookie, verifyPassword } from "@/server/auth";
import { findUserByEmail, isOnboardingRequired, toPublicUser } from "@/server/user-service";
import { jsonError, readJsonBody } from "@/server/http";

export async function POST(request: Request) {
  const body = await readJsonBody<{ email?: string; password?: string }>(request);
  const email = body?.email?.trim().toLowerCase() ?? "";
  const password = body?.password ?? "";
  if (!isValidEmail(email) || !password) {
    return jsonError("VALIDATION_ERROR", "ایمیل و رمز عبور را کامل وارد کن.", 422);
  }
  const user = await findUserByEmail(email);
  // Dummy hash timing equalization for unknown users (best effort).
  if (!user?.passwordHash) {
    await hashPassword(password).catch(() => "");
    return jsonError("INVALID_CREDENTIALS", "ایمیل یا رمز عبور درست نیست.", 401);
  }
  if (!(await verifyPassword(password, user.passwordHash))) {
    return jsonError("INVALID_CREDENTIALS", "ایمیل یا رمز عبور درست نیست.", 401);
  }
  await setSessionCookie(user.id);
  return Response.json({ ok: true, onboardingRequired: await isOnboardingRequired(user.id), user: toPublicUser(user) });
}
