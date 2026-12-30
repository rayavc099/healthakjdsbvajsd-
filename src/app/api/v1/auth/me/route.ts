import { getCurrentUser } from "@/server/auth";
import { isOnboardingRequired, toPublicUser } from "@/server/user-service";
import { jsonError } from "@/server/http";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  return Response.json({ ok: true, user: toPublicUser(user), onboardingRequired: await isOnboardingRequired(user.id) });
}
