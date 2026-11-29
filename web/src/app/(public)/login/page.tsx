import { Suspense } from "react";

import { LoadingState } from "@/components/ui";
import { LoginScreen } from "@/features/auth/login-screen";

export const metadata = { title: "Sign in" };

export default function PublicLoginPage() {
  return (
    <Suspense fallback={<LoadingState />}>
      <LoginScreen />
    </Suspense>
  );
}
