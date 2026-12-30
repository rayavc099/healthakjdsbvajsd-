/**
 * P2-T03 — the weekly Jalali meal plan screen.
 *
 * The week always runs Saturday → Friday, whatever day the user opens it
 * on. The numbers come from the server, which computes every recipe's
 * nutrition from the reference foods; the client only sends the changes.
 */
import { redirect } from "next/navigation";
import Link from "next/link";
import { BottomNav, ScreenHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/auth";
import { getWeekPlan } from "@/server/meal-plan-service";
import { formatJalaliDate, isValidIsoDate, jalaliWeekStartIso } from "@/lib/meal-plan";
import { formatFaNumber } from "@/lib/fa";
import { PlanWeek } from "./PlanWeek";
import styles from "./plans.module.css";

export default async function PlansPage({
  searchParams,
}: {
  searchParams: Promise<{ week?: string | string[] }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/plans");

  const params = await searchParams;
  const raw = Array.isArray(params.week) ? params.week[0] : params.week;
  const requested = raw && isValidIsoDate(raw) ? raw : new Date().toISOString().slice(0, 10);
  const startDate = jalaliWeekStartIso(requested);

  const week = await getWeekPlan(user.id, requested);

  return (
    <>
      <ScreenHeader
        title="برنامه غذایی هفته"
        subtitle={`${formatJalaliDate(week.startDate)} تا ${formatJalaliDate(week.endDate)} · شنبه تا جمعه`}
      >
        <div className={styles.headerLinks}>
          <Link href="/recipes" className={styles.headerLink}>
            کتابخانه رسپی
          </Link>
          <Link href="/shopping-list" className={styles.headerLink}>
            فهرست خرید
          </Link>
        </div>
      </ScreenHeader>
      <main className={styles.main}>
        <PlanWeek week={week} />
      </main>
      <BottomNav active="nutrition" />
    </>
  );
}
