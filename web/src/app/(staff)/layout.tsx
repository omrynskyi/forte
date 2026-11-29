import { Suspense } from "react";

import { StaffShell } from "@/components/shell/staff-shell";
import { LoadingState } from "@/components/ui";

// usePathname() in the shell is runtime data, so it needs a Suspense boundary (Cache Components).
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<LoadingState />}>
      <StaffShell>{children}</StaffShell>
    </Suspense>
  );
}
