import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/server/auth";
import { isOnboardingRequired } from "@/server/user-service";
import { LoginForm } from "./LoginForm";

export default async function LoginPage() {
  const user = await getCurrentUser();
  if (user) {
    redirect((await isOnboardingRequired(user.id)) ? "/onboarding" : "/");
  }
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}
