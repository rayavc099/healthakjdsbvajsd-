import { redirect } from "next/navigation";
import Link from "next/link";
import { BottomNav, ScreenHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/auth";
import { formatFaDateJalali } from "@/lib/fa";
import { KnowledgeClient } from "./KnowledgeClient";
import styles from "./knowledge.module.css";

/**
 * Personal knowledge center (P5-T04, spec 11.9): short Persian educational
 * articles on calories, protein, fiber, BMR/TDEE, water and exercise form.
 */
export default async function KnowledgePage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/knowledge");

  return (
    <>
      <ScreenHeader title="مرکز دانش" subtitle={`آموزش‌های کاربردی · ${formatFaDateJalali(new Date())}`}>
        <Link className={styles.backLink} href="/reports/summary">
          گزارش‌ها
        </Link>
      </ScreenHeader>

      <main className={styles.main}>
        <KnowledgeClient />
      </main>

      <BottomNav active="reports" />
    </>
  );
}
