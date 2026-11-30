/**
 * Pure logic for Admin home (C-03, RUN-6): which button the run card shows, the headline and lead
 * copy, the at-risk and setup banners, and the small summaries on the cards. No React and no `@/`
 * imports so `npm test` (node --test) can load this file directly. Countdown colors (D28) live in
 * components/countdown-state.ts; this file never re-decides them.
 */
import type { components } from "../../lib/api/schema";
import { formatCutoff, formatLongDate } from "../runs/run-format.ts";

type S = components["schemas"];
export type Dashboard = S["DashboardOut"];
export type RunStateName = S["RunState"];

/** The page re-reads the dashboard this often, and whenever the window regains focus (RUN-6). */
export const DASHBOARD_REFETCH = { refetchInterval: 30_000, refetchOnWindowFocus: true } as const;

// ---------------------------------------------------------------------------------------------
// Run card

export type RunCta = { label: "Start payroll" | "Review and approve" | "Open payroll"; href: string };

/** No run (or a cancelled one) -> Start payroll; submitted -> Review and approve; else -> Open payroll. */
export function runCta(run: { id: string; state: RunStateName } | null): RunCta {
  if (!run || run.state === "cancelled") return { label: "Start payroll", href: "/payroll" };
  const href = `/payroll/runs/${run.id}`;
  return run.state === "submitted" ? { label: "Review and approve", href } : { label: "Open payroll", href };
}

const HANDLED: ReadonlySet<string> = new Set(["approved", "processing", "paid"]);

/** Approved or later: the "late" warning no longer applies (matches the API's `_DONE`). */
export function isHandled(state: RunStateName | null | undefined): boolean {
  return !!state && HANDLED.has(state);
}

/** "Friday, Nov 13" (no year) from an API calendar date. */
export function payDayLabel(iso: string): string {
  return formatLongDate(iso).split(",").slice(0, 2).join(",");
}

/** "Payroll for Friday, Nov 13", or a plain title when no pay period exists yet. */
export function pageTitle(d: Pick<Dashboard, "next_period">): string {
  return d.next_period ? `Payroll for ${payDayLabel(d.next_period.pay_date)}` : "Payroll";
}

/** A lead sentence with its one actionable fact pulled out, so the page can set the fact in bold (G7). */
export type Lead = { before: string; fact: string | null; after: string };

const lead = (before: string, fact: string | null = null, after = ""): Lead => ({ before, fact, after });

/** One line under the title: the deadline (the one fact you can act on), or what happened. */
export function pageLead(d: Pick<Dashboard, "next_period" | "current_run" | "at_risk" | "cutoff_at">): Lead {
  if (!d.next_period) return lead("No pay period is open yet. Finish company setup to start payroll.");
  if (d.at_risk) return lead("The cutoff has passed and payroll isn't approved. Act now to keep paychecks on time.");
  const cutoff = d.cutoff_at ? formatCutoff(d.cutoff_at) : null;
  const state = d.current_run?.state ?? null;
  switch (state) {
    case null:
    case "cancelled":
      return cutoff ? lead("Approve by ", cutoff, ". Start the payroll so it's ready in time.") : lead("Start the payroll so it's ready in time.");
    case "draft":
      return cutoff ? lead("It's still a draft. Approve by ", cutoff, ".") : lead("It's still a draft.");
    case "submitted":
      return cutoff ? lead("It's waiting for you. Approve by ", cutoff, ".") : lead("It's waiting for you.");
    case "approved":
    case "processing":
      return lead("Approved. The money is on its way for ", payDayLabel(d.next_period.pay_date), ".");
    case "paid":
      return lead("Paid. Your team's money went out for ", payDayLabel(d.next_period.pay_date), ".");
    case "failed":
      return lead("The payment didn't go through. Open the payroll to retry it.");
  }
}

/** The run card's heading: where the run is, in words (G5). */
export function runStatusTitle(run: Pick<Dashboard, "current_run">["current_run"]): string {
  if (!run || run.state === "cancelled") return "Not started yet";
  switch (run.state) {
    case "draft":
      return "Draft, not submitted yet";
    case "submitted":
      return "Waiting for your approval";
    case "approved":
      return "Approved";
    case "processing":
      return "Sending payment";
    case "paid":
      return "Paid";
    case "failed":
      return "Payment failed";
  }
}

/** Plain sentence at the foot of the run card: what happens next, said once. */
export function runStateNote(run: Pick<Dashboard, "current_run">["current_run"], formatWhen: (iso: string) => string): string {
  if (!run || run.state === "cancelled") return "Payroll for this period hasn't been started yet.";
  const who = plural(run.employee_count, "person", "people");
  switch (run.state) {
    case "draft":
      return `A Payroll Manager submits it, then you approve it. ${who}.`;
    case "submitted":
      return run.submitted_at ? `Submitted ${formatWhen(run.submitted_at)}. Hours are locked. ${who}.` : `Submitted. Hours are locked. ${who}.`;
    case "approved":
      return run.approved_at ? `Approved ${formatWhen(run.approved_at)}.` : "Approved.";
    case "processing":
      return "Payments are on the way to your team.";
    case "paid":
      return run.paid_at ? `Paid ${formatWhen(run.paid_at)}. Paystubs are ready.` : "Paid. Paystubs are ready.";
    case "failed":
      return "Nothing was lost. You can retry from the payroll page.";
  }
}

/** The run's money, integer cents. Null before a run exists, so the page shows no empty total (H5). */
export function runFigures(run: Dashboard["current_run"]) {
  if (!run || run.state === "cancelled") return null;
  const t = run.totals;
  return {
    cost: t.company_cost_cents,
    net: t.net_cents,
    withheld: t.employee_taxes_cents + t.deductions_cents,
    employerTaxes: t.employer_taxes_cents,
  };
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
      ? "Payroll hasn't been started and the cutoff has passed. Start and approve it as soon as you can."
      : state === "draft"
        ? "The payroll is still a draft and the cutoff has passed. Submit it, then approve it as soon as you can."
        : "The cutoff has passed and the payroll isn't approved yet. Approve it as soon as you can.";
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

function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * One line for everyone who will be left out of the run (H6): "Rosa Delgado and Sam Whitfield
 * can't be paid yet." Each person's record lists what's missing, so the line doesn't repeat it.
 */
export function notReadyLine(blockers: Dashboard["not_ready"], max = 3): string | null {
  if (blockers.length === 0) return null;
  const names = blockers.slice(0, max).map((b) => b.employee_name);
  const more = blockers.length - names.length;
  const who = more > 0 ? `${names.join(", ")} and ${more} more` : joinNames(names);
  return `${who} can't be paid yet.`;
}

/** "Just now", "12 min ago", "3 h ago", "Yesterday", else "Nov 9". `now` is injected for tests. */
export function formatRelative(iso: string, now: number): string {
  const diff = Math.max(0, now - Date.parse(iso));
  const min = Math.floor(diff / 60_000);
  if (min < 1) return "Just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  if (h < 48) return "Yesterday";
  return new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric" }).format(new Date(iso));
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
