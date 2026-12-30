import { redirect } from "next/navigation";
import { BottomNav, ScreenHeader } from "@/components/ui";
import { LiveDashboard } from "@/components/home/LiveDashboard";
import { LogoutButton } from "@/components/LogoutButton";
import { getCurrentUser } from "@/server/auth";
import { buildDashboard } from "@/server/dashboard-service";
import { formatFaDateJalali } from "@/lib/fa";
import { brand } from "@/lib/brand";

/**
 * Home (P1-T06): the live dashboard.
 * Goal and macro targets come from the engine snapshot, consumed numbers from
 * the user's own logged meals, water from the user's own log.
 */
export default async function HomePage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/");

  const dashboard = await buildDashboard(user.id, user.timezone ?? "Asia/Tehran");
  const today = formatFaDateJalali(new Date());

  return (
    <>
      <ScreenHeader title={brand.name} subtitle="خلاصه امروز و پیشرفتت">
        <LogoutButton />
      </ScreenHeader>
      <main>
        <LiveDashboard data={dashboard} todayLabel={today} />
      </main>
      <BottomNav active="home" />
    </>
  );
}
