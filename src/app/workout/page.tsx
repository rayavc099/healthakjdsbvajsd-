/**
 * P3-T04 — workout dashboard.
 *
 * Shows the user's active workout plan and recent sessions. Entry point to
 * the workout player.
 */
import { redirect } from "next/navigation";
import { BottomNav, Card, ScreenHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/auth";
import { listWorkoutPlans } from "@/server/workout-plan-service";
import { listWorkoutSessions } from "@/server/workout-session-service";
import { formatFaNumber } from "@/lib/fa";
import Link from "next/link";
import styles from "./workout.module.css";

export default async function WorkoutPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/workout");

  const [plans, sessions] = await Promise.all([
    listWorkoutPlans(user.id),
    listWorkoutSessions(user.id),
  ]);

  return (
    <>
      <ScreenHeader title="ورزش" subtitle="تمرین و برنامه‌های شخصی" />
      <main className={styles.main}>
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>برنامه تمرینی فعال</h2>
          {plans.length === 0 ? (
            <p className={styles.empty}>برنامه تمرینی فعالی ندارید.</p>
          ) : (
            <ul className={styles.planList}>
              {plans.map((plan) => (
                <li key={plan.id} className={styles.planItem}>
                  <Link href={`/workout/plan/${plan.id}`} className={styles.planLink}>
                    {plan.titleFa}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>جلسات اخیر</h2>
          {sessions.length === 0 ? (
            <p className={styles.empty}>هیچ جلسه تمرینی ثبت نشده است.</p>
          ) : (
            <ul className={styles.sessionList}>
              {sessions.map((s) => (
                <li key={s.id} className={styles.sessionItem}>
                  <Link
                    href={`/workout/player/${s.id}`}
                    className={styles.sessionLink}
                  >
                    <div className={styles.sessionInfo}>
                      <span className={styles.sessionTitle}>
                        {s.titleFa ?? "جلسه تمرین"}
                      </span>
                      <span className={styles.sessionDate}>
                        {new Date(s.startedAt).toLocaleDateString("fa-IR")}
                      </span>
                    </div>
                    <div className={styles.sessionMeta}>
                      <span className={styles.setCount}>
                        {formatFaNumber(s.setCount)} ست
                      </span>
                      {s.completed ? (
                        <span className={styles.statusDone}>تکمیل شده</span>
                      ) : (
                        <span className={styles.statusPending}>در حال اجرا</span>
                      )}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className={styles.actions}>
          <Link href="/workout/player/new" className={styles.btnStart}>
            شروع جلسه جدید
          </Link>
        </div>
      </main>
      <BottomNav active="workout" />
    </>
  );
}
