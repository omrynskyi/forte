import type { ReactNode } from "react";

import { STEPS, type StepKey } from "./helpers";

/** The frame every step shares (Admin-Setup.dc.html): eyebrow, serif title, one line of help. */
export function StepCard({
  step,
  title,
  lead,
  children,
}: {
  step: StepKey;
  title: string;
  lead: string;
  children: ReactNode;
}) {
  const index = STEPS.findIndex((s) => s.key === step);
  return (
    <section aria-labelledby={`setup-${step}-title`} className="flex flex-col gap-6 rounded-lg bg-paper-alt p-6 md:p-8">
      <div className="flex flex-col gap-2">
        <p className="eyebrow">
          Step {index + 1} of {STEPS.length}
        </p>
        <h2 id={`setup-${step}-title`} className="text-heading m-0">
          {title}
        </h2>
        <p className="m-0 text-ink-soft">{lead}</p>
      </div>
      {children}
    </section>
  );
}

export const FIELD_GRID = "grid grid-cols-[repeat(auto-fit,minmax(min(260px,100%),1fr))] gap-6";
