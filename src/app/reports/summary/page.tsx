import { redirect } from "next/navigation";
import Link from "next/link";
import { BottomNav, ScreenHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/auth";
import { formatFaDateJalali } from "@/lib/fa";
import { SummaryClient } from "./SummaryClient";
import styles from "../reports.module.css";

/**
 * Reports hub (P5-T02): daily / weekly / monthly summaries of calories,
 * macros, water, workouts, weight trend and habits, plus the deterministic
 * weekly Smart Coach text — all from the user's own logged data.
 */
export default async function ReportsSummaryPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/reports/summary");

  return (
    <>
      <ScreenHeader title="گزارش‌ها" subtitle={`داده‌های ثبت‌شده شما · ${formatFaDateJalali(new Date())}`}>
        <Link className={styles.backLink} href="/reports">
          روند وزن
        </Link>
      </ScreenHeader>

      <main className={styles.main}>
        <SummaryClient />
      </main>

      <BottomNav active="reports" />
    </>
  );
}
