import { redirect } from "next/navigation";
import { ScreenHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/auth";
import { todayInTimeZone } from "@/lib/meal";
import { formatFaDateJalali } from "@/lib/fa";
import { VoiceLogger } from "./VoiceLogger";
import styles from "../nutrition.module.css";

/**
 * /nutrition/voice — P2-T07 «ثبت صوتی».
 *
 * Record voice (or type the transcript) → the deterministic simulator
 * decomposes it into food components with uncertainty ranges → the user
 * corrects and confirms → the meal is logged through the authoritative
 * meal pipeline with `source: "voice"`.
 */
export default async function VoicePage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/nutrition/voice");

  return (
    <>
      <ScreenHeader
        title="ثبت صوتی"
        subtitle={`${formatFaDateJalali(new Date())} · بگویید چه غذا خوردید`}
      />
      <main className={styles.main}>
        <VoiceLogger />
      </main>
    </>
  );
}
