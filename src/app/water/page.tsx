import { redirect } from "next/navigation";
import Link from "next/link";
import { BottomNav, ScreenHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/auth";
import { getWaterOverview } from "@/server/water-service";
import { formatFaDateJalali } from "@/lib/fa";
import { WaterClient } from "./WaterClient";
import styles from "./water.module.css";

/**
 * Water screen (P1-T07): adjustable goal, personal glass, quick amounts,
 * other drinks in a separate category, in-app reminder and weekly history.
 */
export default async function WaterPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/water");

  const overview = await getWaterOverview(user.id, user.timezone ?? "Asia/Tehran");

  return (
    <>
      <ScreenHeader title="آب و هیدراتاسیون" subtitle={formatFaDateJalali(new Date())}>
        <Link className={styles.backLink} href="/">
          بازگشت
        </Link>
      </ScreenHeader>

      <main className={styles.main}>
        <WaterClient initial={overview} />
      </main>

      <BottomNav active="home" />
    </>
  );
}
