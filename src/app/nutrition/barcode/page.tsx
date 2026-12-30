import { redirect } from "next/navigation";
import { BottomNav, ScreenHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/auth";
import { BarcodeScanner } from "./BarcodeScanner";
import styles from "../nutrition.module.css";

/**
 * «ثبت با بارکد» (P2-T06).
 *
 * The screen the product promises: scan the barcode with the device
 * camera (or type it), read the product's nutrition label and its
 * allergens, and log it as a meal.
 *
 * The camera is a convenience, not a requirement — the screen says so
 * plainly and the manual path always works, which is what makes the
 * feature usable in the preview build and on browsers without a barcode
 * detector.
 *
 * The packaged products come from the application's OWN database, so the
 * lookup never depends on an external API being up (spec 5.2 / 6.4).
 */
export default async function BarcodeLogPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/nutrition/barcode");

  return (
    <>
      <ScreenHeader
        title="ثبت با بارکد"
        subtitle="بارکد محصول را اسکن کنید، برچسب و آلرژن‌ها را ببینید، بعد ثبت کنید"
      />
      <main className={styles.main}>
        <BarcodeScanner />
      </main>
      <BottomNav active="nutrition" />
    </>
  );
}
