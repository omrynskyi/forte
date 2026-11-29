import { Suspense } from "react";

import { LoadingState } from "@/components/ui";
import { VerifyScreen } from "@/features/auth/verify-screen";

export const metadata = { title: "Signing you in" };

export default function PublicAuthVerifyPage() {
  return (
    <Suspense fallback={<LoadingState label="Signing you in" />}>
      <VerifyScreen />
    </Suspense>
  );
}
