import { Suspense } from "react";

import { LoadingState } from "@/components/ui";
import { NewCorrection } from "@/features/corrections/new-correction";

export const metadata = { title: "Fix a mistake" };

export default function StaffCorrectionsNewPage() {
  return (
    <Suspense fallback={<LoadingState />}>
      <NewCorrection />
    </Suspense>
  );
}
