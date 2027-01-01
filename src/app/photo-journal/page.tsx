import { redirect } from "next/navigation";
import Link from "next/link";
import { BottomNav, ScreenHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/auth";
import { formatFaDateJalali } from "@/lib/fa";
import { PhotoJournalClient } from "./PhotoJournalClient";
import styles from "./photo-journal.module.css";

/**
 * Body-progress photo journal (P5-T03): private, locked photo entries with
 * side-by-side comparison, permanent deletion, and a separate explicit
 * AI-training consent that defaults to "no use".
 */
export default async function PhotoJournalPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/photo-journal");

  return (
    <>
      <ScreenHeader title="ژورنال تصویری" subtitle={`پیشرفت بدن شما · ${formatFaDateJalali(new Date())}`}>
        <Link className={styles.backLink} href="/reports/summary">
          گزارش‌ها
        </Link>
      </ScreenHeader>

      <main className={styles.main}>
        <PhotoJournalClient />
      </main>

      <BottomNav active="reports" />
    </>
  );
}
