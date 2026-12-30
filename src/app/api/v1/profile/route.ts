import { eq } from "drizzle-orm";
import { getCurrentUser } from "@/server/auth";
import { getDb } from "@/data/db";
import { userProfiles } from "@/data/schema";
import { getCurrentGoalRow, getProfileByUserId } from "@/server/user-service";
import { summaryFromStoredProfile, updateGoal, updateProfile } from "@/server/profile-service";
import { validateGoalUpdate, validateProfileUpdate } from "@/lib/profile";
import { jsonError, readJsonBody } from "@/server/http";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const profile = await getProfileByUserId(user.id);
  if (!profile) return jsonError("PROFILE_NOT_FOUND", "پروفایل سلامت هنوز ساخته نشده است.", 404);
  const goal = await getCurrentGoalRow(user.id);
  return Response.json({ ok: true, profile, goal, summary: summaryFromStoredProfile(profile, goal) });
}

/**
 * PATCH /api/v1/profile — edit the health profile (P1-T09).
 *
 * A goal change creates a NEW goal row with a fresh engine snapshot instead
 * of overwriting the old one (spec 14.5: past advice stays reproducible).
 */
export async function PATCH(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);
  const body = await readJsonBody<Record<string, unknown>>(request);
  if (!body) return jsonError("VALIDATION_ERROR", "اطلاعات ناقص است.", 422);

  // A goal change comes as a nested `goal` object.
  const goalInput = body.goal as Record<string, unknown> | undefined;
  const profileBody = { ...body };
  delete profileBody.goal;

  let updatedProfile = null;
  let updatedGoal = null;
  let summary = null;

  const hasProfileFields = Object.keys(profileBody).length > 0;
  if (hasProfileFields) {
    const validation = validateProfileUpdate(profileBody as never);
    if (!validation.valid || !validation.value) {
      return jsonError("VALIDATION_ERROR", "اطلاعات پروفایل معتبر نیست.", 422, {
        issues: validation.issues,
      });
    }
    const result = await updateProfile(user.id, validation.value as never);
    if (!result.ok) return jsonError("VALIDATION_ERROR", result.messageFa, 422);
    updatedProfile = result.profile;
  }

  if (goalInput) {
    const validation = validateGoalUpdate(goalInput as never);
    if (!validation.valid || !validation.value) {
      return jsonError("VALIDATION_ERROR", "اطلاعات هدف معتبر نیست.", 422, { issues: validation.issues });
    }
    const result = await updateGoal(user.id, validation.value as never);
    if (!result.ok) return jsonError("VALIDATION_ERROR", result.messageFa, 422);
    updatedGoal = result.goal;
    summary = result.summary;
  }

  if (!updatedProfile && !updatedGoal) {
    return jsonError("VALIDATION_ERROR", "فیلد قابل ویرایشی ارسال نشد.", 422);
  }

  const profile = updatedProfile ?? (await getProfileByUserId(user.id));
  const goal = updatedGoal ?? (await getCurrentGoalRow(user.id));
  return Response.json({
    ok: true,
    profile,
    goal,
    summary: summary ?? summaryFromStoredProfile(profile, goal),
  });
}
