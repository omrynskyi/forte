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
    <nav
      aria-label="Setup progress"
      className="flex flex-col gap-5 rounded-lg border border-line-soft bg-card p-6 shadow-card"
    >
      <div className="flex flex-col gap-3">
        <p className="eyebrow">Progress</p>
        <p className="m-0 text-base font-semibold text-ink">
          {count} of {STEPS.length} done
        </p>
        <div
          role="progressbar"
          aria-label="Setup progress"
          aria-valuemin={0}
          aria-valuemax={STEPS.length}
          aria-valuenow={count}
          className="h-2 overflow-hidden rounded-full bg-track"
        >
          <div className="h-full rounded-full bg-ink transition-[width]" style={{ width: `${(count / STEPS.length) * 100}%` }} />
        </div>
      </div>

      <ol className="m-0 flex list-none flex-col gap-1 p-0">
        {STEPS.map((step, i) => {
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
                  "flex min-h-12 w-full items-center gap-3 rounded-sm px-3 py-2 text-left text-base",
                  current ? "bg-track font-bold text-ink" : "text-ink-soft",
                  open ? "hover:bg-track" : "cursor-not-allowed text-ink-muted",
                )}
              >
                <span
                  aria-hidden
                  className={cx(
                    "flex size-7 shrink-0 items-center justify-center rounded-full border-2 text-sm font-bold",
                    done[step.key] ? "border-ink bg-ink text-on-ink" : "border-ink-muted text-ink-muted",
                    current && !done[step.key] && "border-ink text-ink",
                  )}
                >
                  {done[step.key] ? "✓" : i + 1}
                </span>
                <span className="flex min-w-0 flex-col">
                  <span>{step.label}</span>
                  <span className="text-[13px] font-normal leading-[18px] text-ink-muted">{STATUS_TEXT[status]}</span>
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
