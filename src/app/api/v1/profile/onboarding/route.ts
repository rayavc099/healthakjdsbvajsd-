import { getCurrentUser } from "@/server/auth";
import { saveOnboarding, buildHealthSummary } from "@/server/profile-service";
import { validateOnboarding, type OnboardingInput } from "@/lib/profile";
import { jsonError, readJsonBody } from "@/server/http";

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "برای تکمیل آنبوردینگ ابتدا وارد شو.", 401);

  const input = await readJsonBody<OnboardingInput>(request);
  if (!input) return jsonError("VALIDATION_ERROR", "اطلاعات ناقص است.", 422);

  let validated;
  try {
    validated = validateOnboarding(input);
  } catch (e) {
    const faErrors = (e as Error & { faErrors?: string[] }).faErrors ?? [(e as Error).message];
    return jsonError("VALIDATION_ERROR", faErrors.join("؛ "), 422, { errors: faErrors });
  }
  const summary = await saveOnboarding(user.id, input, validated);
  return Response.json({ ok: true, summary });
}
