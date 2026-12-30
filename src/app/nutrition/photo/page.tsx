import { redirect } from "next/navigation";
import { BottomNav, ScreenHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/auth";
import { getDailyPhotoLimit, listPhotoDishes } from "@/server/photo-analysis-service";
import { PhotoLogger } from "./PhotoLogger";
import styles from "../nutrition.module.css";

/**
 * «ثبت با تصویر» (P2-T05).
 *
 * The screen the product promises: a photo → a list of components with an
 * amount and a confidence → the user corrects the oil, the sauce and the
 * amounts → the numbers come from the reference database → the meal is
 * logged.
 *
 * Until P4 there is no vision model behind the screen, so the dish is
 * picked by hand (quick selection) and the components are proposed by the
 * deterministic simulator. The screen says so, plainly.
 */
export default async function PhotoLogPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/nutrition/photo");

  const [dishes, dailyLimit] = await Promise.all([
    listPhotoDishes(user.id),
    getDailyPhotoLimit(user.id),
  ]);

  return (
    <>
      <ScreenHeader
        title="ثبت با تصویر"
        subtitle="عکس غذا را بردارید، اجزا را اصلاح کنید، بعد ثبت کنید"
      />
      <main className={styles.main}>
        <PhotoLogger dishes={dishes} dailyLimit={dailyLimit} />
      </main>
      <BottomNav active="nutrition" />
    </>
  );
}
