import { Suspense } from "react";

import { EmployeeShell } from "@/components/shell/employee-shell";
import { LoadingState } from "@/components/ui";

// Task D-02. Phone-first frame, guard and bottom tab bar live in the shell (client component).
// usePathname() is runtime data, so the shell sits inside a Suspense boundary (Cache Components).
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="min-h-dvh bg-paper text-ink">
          <div className="mx-auto max-w-[480px]">
            <LoadingState label="Loading your pay" />
          </div>
        </div>
      }
    >
      <EmployeeShell>{children}</EmployeeShell>
    </Suspense>
  );
}
