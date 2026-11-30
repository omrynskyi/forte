"use client";

import type { ReactNode } from "react";

import { cx } from "@/components/ui";

import { STEPS, doneCount, doneMap, isUnlocked, stepStatus, type StepKey } from "./helpers";
import type { Schemas } from "@/lib/api/client";

type Setup = Schemas["SetupChecklist"] | null;

const STATUS_TEXT = { done: "Done", current: "In progress", todo: "To do" } as const;

/** Progress and navigation: finished steps and the next one are buttons, later ones are locked. */
export function Checklist({
  setup,
  active,
  onSelect,
  footer,
}: {
  setup: Setup;
  active: StepKey;
  onSelect: (key: StepKey) => void;
  footer?: ReactNode;
}) {
  const done = doneMap(setup);
  const count = doneCount(setup);
  return (
    <nav aria-label="Setup progress" className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-[13px] font-medium text-ink">Company setup</span>
          <span className="num text-note">
            {count} of {STEPS.length} done
          </span>
        </div>
        <div
          role="progressbar"
          aria-label="Setup progress"
          aria-valuemin={0}
          aria-valuemax={STEPS.length}
          aria-valuenow={count}
          className="h-1.5 overflow-hidden rounded-[3px] bg-track"
        >
          <div className="h-full rounded-[3px] bg-ink transition-[width]" style={{ width: `${(count / STEPS.length) * 100}%` }} />
        </div>
      </div>

      <ol className="m-0 flex list-none flex-col gap-0.5 p-0">
        {STEPS.map((step) => {
          const status = stepStatus(setup, step.key, active);
          const open = isUnlocked(setup, step.key);
          const current = step.key === active;
          return (
            <li key={step.key}>
              <button
                type="button"
                disabled={!open}
                aria-current={current ? "step" : undefined}
                onClick={() => onSelect(step.key)}
                className={cx(
                  "flex min-h-11 w-full items-center gap-3 rounded-sm px-3 py-2 text-left text-[15px]",
                  current ? "bg-track font-medium text-ink" : done[step.key] ? "text-ink-soft" : "text-ink-muted",
                  open ? "hover:bg-track" : "cursor-not-allowed",
                )}
              >
                {done[step.key] ? (
                  <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-full bg-ink">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--on-ink)" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M5 12l5 5 9-10" />
                    </svg>
                  </span>
                ) : (
                  <span
                    aria-hidden
                    className={cx("size-5 shrink-0 rounded-full", current ? "border-2 border-ink" : "border-[1.5px] border-line-strong")}
                  />
                )}
                <span>
                  {step.label}
                  <span className="sr-only">, {STATUS_TEXT[status]}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      {footer}
    </nav>
  );
}
