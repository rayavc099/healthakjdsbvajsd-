import { redirect } from "next/navigation";
import Link from "next/link";
import { BottomNav, ScreenHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/auth";
import { getWeightReport } from "@/server/weight-service";
import { formatFaDateJalali } from "@/lib/fa";
import { WeightClient } from "./WeightClient";
import styles from "./reports.module.css";

/**
 * Reports (P1-T08): weight history, the 7-day moving-average trend, BMI
 * shown together with the trend and the waist, and the body measurements.
 */
export default async function ReportsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/reports");

  const report = await getWeightReport(user.id);

  return (
    <>
      <ScreenHeader title="گزارش‌ها" subtitle={`بدن و روند · ${formatFaDateJalali(new Date())}`}>
        <Link className={styles.backLink} href="/">
          بازگشت
        </Link>
      </ScreenHeader>

      <main className={styles.main}>
        <WeightClient initial={report} />
      </main>

      <BottomNav active="reports" />
    </>
  );
}
