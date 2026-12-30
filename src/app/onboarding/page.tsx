import { redirect } from "next/navigation";
import { getCurrentUser } from "@/server/auth";
import { getProfileByUserId } from "@/server/user-service";
import { OnboardingWizard } from "./OnboardingWizard";

export default async function OnboardingPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/onboarding");
  const profile = await getProfileByUserId(user.id);
  if (profile) redirect("/");
  return <OnboardingWizard />;
}
