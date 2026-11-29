/**
 * Pure logic for the Admin approve panel (C-09). No React and no `@/` imports so `npm test`
 * (node --test) can load this file directly. Money stays integer cents.
 */
import { formatCutoff, runErrorMessage, type RunItem, type RunState } from "./run-format.ts";

// ---------------------------------------------------------------------------------------------
// "What leaves your bank account"

type Totals = {
  net_cents: number;
  employee_taxes_cents: number;
  deductions_cents: number;
  employer_taxes_cents: number;
  company_cost_cents: number;
};

export type BankRow = { key: string; label: string; cents: number; detail?: boolean };

export type BankBreakdown = {
  rows: BankRow[];
  totalCents: number;
  /** net + taxes withheld + deductions + employer taxes === company cost. False means the API's totals disagree. */
  reconciles: boolean;
};

/** Employer tax lines summed over every item, grouped the way the design shows them. */
export function employerTaxDetail(items: ReadonlyArray<Pick<RunItem, "employer_taxes">>): BankRow[] {
  let socialSecurity = 0;
  let medicare = 0;
  let unemployment = 0;
  for (const { employer_taxes: t } of items) {
    socialSecurity += t.social_security_cents;
    medicare += t.medicare_cents;
    unemployment += t.futa_cents + t.ca_sui_cents + t.ca_ett_cents;
  }
  return [
    { key: "ss", label: "Social Security, your half", cents: socialSecurity, detail: true },
    { key: "medicare", label: "Medicare, your half", cents: medicare, detail: true },
    { key: "unemployment", label: "Unemployment and training taxes", cents: unemployment, detail: true },
  ];
}

/**
 * Take-home pay + taxes withheld (+ deductions, when there are any) + employer taxes = company cost.
 * The employer-tax detail rows are shown only when they add up to the employer total, so the
 * figures on screen never contradict each other.
 */
export function bankBreakdown(
  totals: Totals,
  items: ReadonlyArray<Pick<RunItem, "employer_taxes">> = [],
): BankBreakdown {
  const rows: BankRow[] = [
    { key: "net", label: "Take-home pay for your team", cents: totals.net_cents },
    { key: "withheld", label: "Taxes withheld, sent to tax agencies", cents: totals.employee_taxes_cents },
  ];
  if (totals.deductions_cents > 0) {
    rows.push({ key: "deductions", label: "Deductions withheld", cents: totals.deductions_cents });
  }
  const detail = employerTaxDetail(items);
  const detailSum = detail.reduce((s, r) => s + r.cents, 0);
  if (detailSum === totals.employer_taxes_cents && items.length > 0) {
    rows.push(...detail);
  } else {
    rows.push({ key: "employer", label: "Employer taxes, your half", cents: totals.employer_taxes_cents });
  }
  const sum = totals.net_cents + totals.employee_taxes_cents + totals.deductions_cents + totals.employer_taxes_cents;
  return { rows, totalCents: totals.company_cost_cents, reconciles: sum === totals.company_cost_cents };
}

// ---------------------------------------------------------------------------------------------
// Live processing (D8): approved -> processing -> paid | failed

export const POLL_INTERVAL_MS = 1000;

/** The states where money is on its way and the screen has to keep asking. */
export function isInFlight(state: RunState | undefined): boolean {
  return state === "approved" || state === "processing";
}

/** For react-query's `refetchInterval`: 1 s while in flight, otherwise stop. */
export function pollInterval(state: RunState | undefined): number | false {
  return isInFlight(state) ? POLL_INTERVAL_MS : false;
}

/** True the moment an in-flight run lands on paid or failed (time to refresh dashboards and lists). */
export function justSettled(prev: RunState | undefined, next: RunState): boolean {
  return isInFlight(prev) && (next === "paid" || next === "failed");
}

export type StepStatus = "done" | "current" | "todo";
export type ProcessingStep = { key: string; label: string; status: StepStatus };

/** The three beats the Admin watches: approved, payment in flight, paid. */
export function processingSteps(state: RunState): ProcessingStep[] {
  const at = state === "paid" ? 3 : state === "processing" ? 1 : state === "approved" ? 0 : -1;
  const labels = ["Approved and locked", "Payment sent, waiting for the bank", "Paid"];
  return labels.map((label, i) => ({
    key: ["approved", "processing", "paid"][i],
    label,
    status: state === "paid" || i < at ? "done" : i === at ? "current" : "todo",
  }));
}

// ---------------------------------------------------------------------------------------------
// Why Approve isn't available, and what API errors mean (D20, RUN-3)

export type ApproveBlock = "separation_of_duties" | "past_cutoff";

type Caller = { display_name?: string | null; email?: string | null };
type BlockInput = {
  state: RunState;
  allowed_actions: readonly string[];
  submitted_by_name: string | null;
  at_risk: boolean;
};

/**
 * Why a submitted run can't be approved by this Admin right now. `allowed_actions` is the source
 * of truth for whether the button shows; this only explains its absence. The API drops "approve"
 * for exactly two reasons: the caller submitted the run, or the cutoff has passed.
 */
export function approveBlocks(run: BlockInput, me: Caller | undefined): ApproveBlock[] {
  if (run.state !== "submitted" || run.allowed_actions.includes("approve")) return [];
  const blocks: ApproveBlock[] = [];
  const submitter = run.submitted_by_name;
  if (submitter && me && (submitter === me.display_name || submitter === me.email)) {
    blocks.push("separation_of_duties");
  }
  if (run.at_risk) blocks.push("past_cutoff");
  return blocks;
}

export function approveBlockText(block: ApproveBlock, run: { cutoff_at: string | null }) {
  if (block === "separation_of_duties") {
    return {
      title: "A different Admin has to approve this",
      body: "You submitted this run, and the person who submits a run can't also approve it. Ask another Admin to review and approve it. You can still cancel it.",
    };
  }
  const when = run.cutoff_at ? ` (${formatCutoff(run.cutoff_at)})` : "";
  return {
    title: "The approval deadline has passed",
    body: `The deadline for this pay period${when} is over, so Forté won't approve this run. Paychecks may be late. You can cancel the run, which unlocks its hours.`,
  };
}

/** Plain-language text for a failed Approve / Cancel / Retry call. */
export function approveErrorMessage(error: unknown): string {
  const detail = (error as { detail?: { code?: unknown; cutoff_at?: unknown } } | null | undefined)?.detail;
  if (detail && typeof detail === "object" && !Array.isArray(detail) && detail.code === "past_cutoff") {
    const at = typeof detail.cutoff_at === "string" ? ` on ${formatCutoff(detail.cutoff_at)}` : "";
    return `The approval deadline passed${at}, so this run can't be approved. Paychecks may be late. You can cancel the run.`;
  }
  if (detail && typeof detail === "object" && !Array.isArray(detail) && detail.code === "payments_unavailable") {
    return "The payments provider isn't responding. Your approval is saved and nothing was paid. Send the payment again in a moment.";
  }
  return runErrorMessage(error);
}
