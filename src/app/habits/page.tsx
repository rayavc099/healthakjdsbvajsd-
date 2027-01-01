import { redirect } from "next/navigation";
import Link from "next/link";
import { BottomNav, ScreenHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/auth";
import { getSummary, listHabits, listPresets } from "@/server/habits-service";
import { formatFaDateJalali } from "@/lib/fa";
import { HabitsClient } from "./HabitsClient";
import styles from "./habits.module.css";

/**
 * Habits screen (P5-T01, spec 11.4): preset + personal habits, today's
 * gentle check-off, and honest streaks. The tone stays supportive —
 * a broken streak is an invitation, never a scolding.
 */
export default async function HabitsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/habits");

  const [habits, presets, summary] = await Promise.all([
    listHabits(user.id, user.timezone),
    Promise.resolve(listPresets()),
    getSummary(user.id, user.timezone),
  ]);

  return (
    <>
      <ScreenHeader title="عادت‌ها" subtitle={`روزمره · ${formatFaDateJalali(new Date())}`}>
        <Link className={styles.backLink} href="/">
          بازگشت
        </Link>
      </ScreenHeader>

      <main className={styles.main}>
        <HabitsClient initial={{ habits, presets, summary }} />
      </main>

      <BottomNav active="home" />
    </>
  );
}
