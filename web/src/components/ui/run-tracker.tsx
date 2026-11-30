/**
 * RunStateTracker (W-01, v2 canvas): Draft -> Submitted -> Approved -> Paid as dots on a line, never
 * pills, so a status can't be mistaken for a button. Finished steps are filled, the current one is
 * ringed. `processing` sits on Approved with "Sending payment"; `failed` and `cancelled` replace
 * the last step with an alert step. Pass the API's run state string; labels here are display only.
 */
import { cx } from "./cx";

export type RunState = "draft" | "submitted" | "approved" | "processing" | "paid" | "failed" | "cancelled";

const STEPS = ["draft", "submitted", "approved", "paid"] as const;
const LABEL: Record<(typeof STEPS)[number], string> = {
  draft: "Draft",
  submitted: "Submitted",
  approved: "Approved",
  paid: "Paid",
};

/** Index of the current step, or -1 for failed/cancelled (the alert step is current instead). */
export function currentStep(state: RunState): number {
  if (state === "processing") return STEPS.indexOf("approved");
  return STEPS.indexOf(state as (typeof STEPS)[number]);
}

export function RunStateTracker({ state, className }: { state: RunState; className?: string }) {
  const terminal = state === "failed" || state === "cancelled";
  // Failed happens after approval; cancelled can happen from draft or submitted, shown after Submitted.
  const cur = terminal ? (state === "failed" ? STEPS.indexOf("paid") : STEPS.indexOf("approved")) : currentStep(state);
  const steps = terminal ? STEPS.slice(0, cur) : STEPS;
  return (
    <ol aria-label="Run progress" className={cx("track max-w-[640px]", className)}>
      {steps.map((s, i) => {
        const done = state === "paid" || i < cur;
        const now = !terminal && i === cur && state !== "paid";
        // A paid run is finished: every dot is filled, and Paid is still the step it's on.
        const current = now || (state === "paid" && s === "paid");
        return (
          <li key={s} className={done ? "is-done" : now ? "is-now" : undefined} aria-current={current ? "step" : undefined}>
            <span className="dot" />
            <span>
              {LABEL[s]}
              {s === "approved" && state === "processing" && <span className="text-note block font-normal">Sending payment</span>}
            </span>
          </li>
        );
      })}
      {terminal && (
        <li className="is-alert" aria-current="step">
          <span className="dot" />
          {state === "failed" ? "Payment failed" : "Cancelled"}
        </li>
      )}
    </ol>
  );
}
