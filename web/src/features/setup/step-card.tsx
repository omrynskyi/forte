import type { ReactNode } from "react";

import type { StepKey } from "./helpers";

/** The frame every step shares (v2 canvas "Setup"): a white card, a title, one line of help. */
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
  return (
    <section aria-labelledby={`setup-${step}-title`} className="flex flex-col gap-6 rounded-lg border border-line bg-card p-6 md:p-8">
      <div className="flex flex-col gap-1.5">
        <h2 id={`setup-${step}-title`} className="text-heading m-0">
          {title}
        </h2>
        <p className="m-0 max-w-[62ch] text-[15px] text-ink-soft">{lead}</p>
      </div>
      {children}
    </section>
  );
}

export const FIELD_GRID = "grid grid-cols-[repeat(auto-fit,minmax(min(260px,100%),1fr))] gap-x-4 gap-y-5";
