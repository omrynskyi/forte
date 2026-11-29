/**
 * Pure logic for Admin home (C-03, RUN-6): which button the run card shows, the headline and lead
 * copy, the at-risk and setup banners, and the small summaries on the cards. No React and no `@/`
 * imports so `npm test` (node --test) can load this file directly. Countdown colors (D28) live in
 * components/countdown-state.ts; this file never re-decides them.
 */
import type { components } from "../../lib/api/schema";
import { blockerReason, formatLongDate, formatMonthDay } from "../runs/run-format.ts";

type S = components["schemas"];
export type Dashboard = S["DashboardOut"];
export type RunStateName = S["RunState"];

/** The page re-reads the dashboard this often, and whenever the window regains focus (RUN-6). */
export const DASHBOARD_REFETCH = { refetchInterval: 30_000, refetchOnWindowFocus: true } as const;

// ---------------------------------------------------------------------------------------------
// Run card

export type RunCta = { label: "Create run" | "Review and approve" | "View"; href: string };

/** No run (or a cancelled one) -> Create run; submitted -> Review and approve; anything else -> View. */
export function runCta(run: { id: string; state: RunStateName } | null): RunCta {
  if (!run || run.state === "cancelled") return { label: "Create run", href: "/payroll" };
  const href = `/payroll/runs/${run.id}`;
  return run.state === "submitted" ? { label: "Review and approve", href } : { label: "View", href };
}

const HANDLED: ReadonlySet<string> = new Set(["approved", "processing", "paid"]);

/** Approved or later: the "late" warning no longer applies (matches the API's `_DONE`). */
export function isHandled(state: RunStateName | null | undefined): boolean {
  return !!state && HANDLED.has(state);
}

/** "Payroll for November 13", or a plain title when no pay period exists yet. */
export function pageTitle(d: Pick<Dashboard, "next_period">): string {
  return d.next_period ? `Payroll for ${formatMonthDay(d.next_period.pay_date)}` : "Payroll";
}

/** One sentence under the title that says what to do next. */
export function pageLead(d: Pick<Dashboard, "next_period" | "current_run" | "at_risk">): string {
  if (!d.next_period) return "No pay period is open yet. Finish company setup to start payroll.";
  const payDay = formatLongDate(d.next_period.pay_date).split(",").slice(0, 2).join(",");
  const state = d.current_run?.state ?? null;
  if (d.at_risk) return "The cutoff has passed and payroll isn't approved. Act now to keep your team's paychecks on time.";
  switch (state) {
    case null:
    case "cancelled":
      return `Your team is paid on ${payDay}. Create the run so it's ready to approve.`;
    case "draft":
      return `Your team is paid on ${payDay}. The run is still a draft, so it needs to be submitted before you can approve it.`;
    case "submitted":
      return `Your team is paid on ${payDay}. The run is prepared and waiting for you.`;
    case "approved":
    case "processing":
      return `Approved. Your team is paid on ${payDay}.`;
    case "paid":
      return `Paid. Your team's money went out for ${payDay}.`;
    case "failed":
      return "The payment didn't go through. Open the run to see what happened and try again.";
  }
}

/** Plain sentence under the run tracker. */
export function runStateNote(run: Pick<Dashboard, "current_run">["current_run"], formatWhen: (iso: string) => string): string {
  if (!run || run.state === "cancelled") return "Payroll for this period hasn't been started yet.";
  switch (run.state) {
    case "draft":
      return "This run is a draft. Hours aren't locked until it's submitted.";
    case "submitted":
      return run.submitted_at
        ? `Submitted on ${formatWhen(run.submitted_at)}. Hours are locked.`
        : "Submitted. Hours are locked.";
    case "approved":
      return run.approved_at ? `Approved on ${formatWhen(run.approved_at)}.` : "Approved.";
    case "processing":
      return "Payments are on the way to your team.";
    case "paid":
      return run.paid_at ? `Paid on ${formatWhen(run.paid_at)}.` : "Paid.";
    case "failed":
      return "The payment failed. Nothing was lost; you can retry from the run.";
  }
}

// ---------------------------------------------------------------------------------------------
// Banners

export type AtRiskBanner = { title: string; body: string };

/** Shown only when the API says the period is at risk (past cutoff, run not approved or later). */
export function atRiskBanner(d: Pick<Dashboard, "at_risk" | "current_run">): AtRiskBanner | null {
  if (!d.at_risk) return null;
  const state = d.current_run?.state ?? null;
  const body =
    state === null || state === "cancelled"
      ? "Payroll hasn't been created yet and the cutoff has passed. Create and approve it as soon as you can."
      : state === "draft"
        ? "The run is still a draft and the cutoff has passed. Submit it, then approve it as soon as you can."
        : "The cutoff has passed and the run isn't approved yet. Approve it as soon as you can.";
  return { title: "At risk of a late paycheck", body };
}

const SETUP_STEPS: ReadonlyArray<readonly [keyof Dashboard["setup"], string]> = [
  ["company_profile", "Company profile"],
  ["funding_account", "Funding account"],
  ["pay_schedule", "Pay schedule"],
  ["team_invited", "Invite your team"],
];

/** Labels of the setup steps still to do, in checklist order. Empty when setup is complete. */
export function setupTodo(setup: Dashboard["setup"]): string[] {
  return SETUP_STEPS.filter(([key]) => !setup[key]).map(([, label]) => label);
}

/** Null when setup is complete; otherwise the banner copy. */
export function setupBanner(d: Pick<Dashboard, "setup_complete" | "setup">): { title: string; body: string } | null {
  if (d.setup_complete) return null;
  const todo = setupTodo(d.setup);
  const left = todo.length > 0 ? ` Still to do: ${todo.join(", ")}.` : "";
  return { title: "Finish setting up your company", body: `Payroll needs a few details before it can run.${left}` };
}

// ---------------------------------------------------------------------------------------------
// Cards

export function plural(n: number, one: string, many: string): string {
  return n === 1 ? `1 ${one}` : `${n} ${many}`;
}

/** Net pay card: the run's integer cents and who it covers. Null before any run exists. */
export function netPaySummary(run: Dashboard["current_run"]): { cents: number; note: string } | null {
  if (!run || run.state === "cancelled") return null;
  return { cents: run.totals.net_cents, note: `For ${plural(run.employee_count, "person", "people")}.` };
}

export type TimesheetSummary = { tone: "none" | "waiting" | "done"; text: string };

/** Pending = open + rejected (still waiting on someone); approved sheets are locked in. */
export function timesheetSummary(t: Dashboard["timesheets"]): TimesheetSummary {
  if (t.hourly_employees === 0) return { tone: "none", text: "Nobody on this run is paid by the hour, so there are no timesheets to approve." };
  const pending = t.open + t.rejected;
  if (pending === 0) {
    return {
      tone: "done",
      text:
        t.hourly_employees === 1
          ? "The 1 hourly timesheet is approved."
          : `All ${t.hourly_employees} hourly timesheets are approved.`,
    };
  }
  const parts = [`${t.approved} of ${t.hourly_employees} approved`];
  if (t.open > 0) parts.push(`${t.open} waiting for approval`);
  if (t.rejected > 0) parts.push(`${t.rejected} sent back`);
  return { tone: "waiting", text: `${parts.join(", ")}.` };
}

/** One sentence per person who will be left out of the run, capped for the card. */
export function notReadyLines(blockers: Dashboard["not_ready"], max = 3): { lines: string[]; more: number } {
  const lines = blockers.slice(0, max).map((b) => blockerReason(b));
  return { lines, more: Math.max(0, blockers.length - max) };
}

/** "Nov 9, 9:12 AM" in Pacific time, matching the run and cutoff screens. */
export function formatWhen(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}
