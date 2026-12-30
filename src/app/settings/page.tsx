import { redirect } from "next/navigation";
import Link from "next/link";
import { BottomNav, ScreenHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/auth";
import { getConsents, getUserSettings, getAiUsageSummary } from "@/server/settings-service";
import { getCurrentGoalRow, getProfileByUserId } from "@/server/user-service";
import { formatFaDateJalali } from "@/lib/fa";
import { SettingsClient } from "./SettingsClient";
import styles from "./settings.module.css";

/**
 * Settings & privacy screen (P1-T09).
 *
 * Everything on this screen is the user's own data: profile and goal editing,
 * unit preferences, the consent switches, the AI usage and its plan cap, and
 * the data export / account deletion rights.
 */
export default async function SettingsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/settings");

  const [settings, consents, usage, profile, goal] = await Promise.all([
    getUserSettings(user.id),
    getConsents(user.id),
    getAiUsageSummary(user.id),
    getProfileByUserId(user.id),
    getCurrentGoalRow(user.id),
  ]);

  return (
    <>
      <ScreenHeader title="تنظیمات و حریم خصوصی" subtitle={formatFaDateJalali(new Date())}>
        <Link className={styles.backLink} href="/">
          بازگشت
        </Link>
      </ScreenHeader>

      <main className={styles.main}>
        <SettingsClient
          initial={{
            settings,
            consents,
            usage,
            profile: profile
              ? {
                  heightCm: profile.heightCm,
                  currentWeightKg: profile.currentWeightKg,
                  waistCm: profile.waistCm,
                  activityLevel: profile.activityLevel,
                }
              : null,
            goal: goal
              ? {
                  goalType: goal.goalType,
                  targetWeightKg: goal.targetWeightKg,
                  activityLevel: goal.activityLevel,
                  sessionsPerWeek: goal.sessionsPerWeek ?? 0,
                }
              : null,
          }}
        />
      </main>

      <BottomNav active="home" />
    </>
  );
}
