import { redirect } from "next/navigation";
import Link from "next/link";
import { BottomNav, Card, ScreenHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/auth";
import { MyFoodsClient } from "./MyFoodsClient";
import styles from "../nutrition.module.css";

/**
 * «غذاهای من» (P1-T05): user-created foods stay private to their owner and
 * are clearly marked as user data, never mixed with the reference database.
 */
export default async function MyFoodsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/nutrition/my-foods");

  return (
    <>
      <ScreenHeader title="غذاهای من" subtitle="غذاهایی که خودت اضافه کرده‌ای، فقط برای توست">
        <Link className={styles.backLink} href="/nutrition">
          بازگشت
        </Link>
      </ScreenHeader>

      <main className={styles.detailMain}>
        <Card className={styles.todayCard}>
          <MyFoodsClient />
        </Card>
      </main>

      <BottomNav active="nutrition" />
    </>
  );
}
