/**
 * Pure helpers for the payroll run screens (C-08; C-09 may reuse them). No React and no `@/`
 * imports so `npm test` (node --test) can load this file directly.
 *
 * Money stays integer cents here; formatting to dollars happens in components via `@/lib/money`.
 */
import type { components } from "../../lib/api/schema";

type S = components["schemas"];
export type RunType = S["RunType"];
export type RunState = S["RunState"];
export type RunAction = S["RunAction"];
export type RunItem = S["RunItemOut"];
export type PayPeriod = S["PayPeriodOut"];

export const RUN_TYPE_LABEL: Record<RunType, string> = {
  regular: "Regular",
  bonus: "Paid outside the schedule",
  correction: "Correction",
  final: "Final paycheck",
};

export const RUN_STATE_LABEL: Record<RunState, string> = {
  draft: "Draft",
  submitted: "Submitted",
  approved: "Approved",
  processing: "Processing payment",
  paid: "Paid",
  failed: "Payment failed",
  cancelled: "Cancelled",
};

/**
 * A run's status as a tag (v2 canvas). Solid = someone has to act; outline = settled; quiet =
 * background. Normal states are quiet and exceptions are loud (G6).
 */
export function runStatusTag(state: RunState): { label: string; tone: "solid" | "outline" | "quiet" } {
  switch (state) {
    case "draft":
      return { label: "Draft", tone: "quiet" };
    case "submitted":
      return { label: "Waiting for approval", tone: "solid" };
    case "approved":
    case "processing":
      return { label: "Sending payment", tone: "outline" };
    case "paid":
      return { label: "Paid", tone: "outline" };
    case "failed":
      return { label: "Payment failed", tone: "solid" };
    case "cancelled":
      return { label: "Cancelled", tone: "quiet" };
  }
}

// ---------------------------------------------------------------------------------------------
// Dates. The API sends calendar dates as "YYYY-MM-DD"; format them in UTC so the browser's time
// zone can never move a pay date to the previous day.

function utcDate(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...opts });
const SHORT = fmt({ month: "short", day: "numeric" });
const SHORT_YEAR = fmt({ month: "short", day: "numeric", year: "numeric" });
const LONG = fmt({ weekday: "long", month: "short", day: "numeric", year: "numeric" });
const MONTH_DAY = fmt({ month: "long", day: "numeric" });

/** "2026-11-13" -> "Nov 13, 2026" */
export function formatDate(iso: string): string {
  return SHORT_YEAR.format(utcDate(iso));
}

/** "2026-11-13" -> "Nov 13" */
export function formatShortDate(iso: string): string {
  return SHORT.format(utcDate(iso));
}

/** "2026-11-13" -> "Friday, Nov 13, 2026" */
export function formatLongDate(iso: string): string {
  return LONG.format(utcDate(iso));
}

/** "2026-11-13" -> "November 13" (page titles: "Payroll for November 13"). */
export function formatMonthDay(iso: string): string {
  return MONTH_DAY.format(utcDate(iso));
}

/** ("2026-10-26", "2026-11-08") -> "Oct 26 to Nov 8, 2026". Null when the run has no period. */
export function formatPeriod(start: string | null | undefined, end: string | null | undefined): string | null {
  if (!start || !end) return null;
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  const from = sameYear ? SHORT.format(utcDate(start)) : SHORT_YEAR.format(utcDate(start));
  return `${from} to ${SHORT_YEAR.format(utcDate(end))}`;
}

/** Approval deadline (an ISO datetime) in Pacific time: "Wed, Nov 11, 5:00 PM PT". */
export function formatCutoff(iso: string): string {
  const s = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
  return `${s} PT`;
}

// ---------------------------------------------------------------------------------------------
// Pay periods

// Same rule as the dashboard (api/app/routers/dashboard.py `_DONE`): a period whose regular run is
// approved, processing or paid is handled; the next one is the earliest that isn't.
const HANDLED: ReadonlySet<string> = new Set(["approved", "processing", "paid"]);

/** The period payroll should be run for next, or null if none are generated yet. */
export function nextOpenPeriod(periods: readonly PayPeriod[]): PayPeriod | null {
  const sorted = [...periods].sort((a, b) => a.pay_date.localeCompare(b.pay_date));
  return sorted.find((p) => !p.regular_run_state || !HANDLED.has(p.regular_run_state)) ?? null;
}

/** Whether the period already has a live (not cancelled) regular run to open instead of creating one. */
export function liveRunId(period: PayPeriod): string | null {
  return period.regular_run_id && period.regular_run_state !== "cancelled" ? period.regular_run_id : null;
}

// ---------------------------------------------------------------------------------------------
// Items

/** "Salary" or "80.0 hours at $24.50". `money` is formatCents (injected for tests). */
export function payBasis(
  item: Pick<RunItem, "pay_type" | "minutes" | "rate_cents">,
  money: (cents: number) => string,
  hours: (minutes: number) => string,
): string {
  if (item.pay_type === "hourly") {
    return `${hours(item.minutes ?? 0)} hours at ${money(item.rate_cents)}`;
  }
  return "Salary";
}

export type ItemTotals = { gross: number; withheld: number; net: number; employerCost: number };

/** Integer sums over the items. Withheld = gross - take home (taxes plus any deductions). */
export function sumItems(items: readonly RunItem[]): ItemTotals {
  return items.reduce<ItemTotals>(
    (t, i) => ({
      gross: t.gross + i.gross_cents,
      withheld: t.withheld + (i.gross_cents - i.net_cents),
      net: t.net + i.net_cents,
      employerCost: t.employerCost + i.employer_cost_cents,
    }),
    { gross: 0, withheld: 0, net: 0, employerCost: 0 },
  );
}

export function people(n: number): string {
  return n === 1 ? "1 person" : `${n} people`;
}

// ---------------------------------------------------------------------------------------------
// "Before you submit"

// Mirrors api/app/services/readiness.py MISSING_LABELS, phrased for a sentence.
const MISSING: Record<string, string> = {
  personal_info: "personal info (SSN, date of birth, address)",
  withholding: "tax withholding (W-4 and DE 4)",
  bank_account: "direct deposit",
  compensation: "a pay rate",
};

function joinList(parts: string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** "Rosa Delgado is left out. They still need direct deposit and a pay rate." */
export function blockerReason(b: { employee_name: string; missing: readonly string[] }): string {
  if (b.missing.includes("inactive")) return `${b.employee_name} is left out. They're no longer employed.`;
  const needs = b.missing.map((m) => MISSING[m] ?? m.replaceAll("_", " "));
  if (needs.length === 0) return `${b.employee_name} is left out.`;
  return `${b.employee_name} is left out. They still need ${joinList(needs)}.`;
}

/**
 * "Before you submit", ordered by what matters (R2): a blocker first, then one line for everyone
 * who's left out (R3), then what's fine. `kind` drives the weight: blockers bold, FYIs muted.
 */
export type Check = { kind: "blocker" | "fyi" | "ok"; text: string };

type CheckInput = {
  timesheets_unapproved: number;
  employee_count: number;
  blockers: ReadonlyArray<{ employee_name: string; missing: readonly string[] }>;
};

/** "Rosa Delgado and Sam Whitfield aren't in this payroll. They haven't finished onboarding." */
export function leftOutLine(blockers: CheckInput["blockers"]): string | null {
  if (blockers.length === 0) return null;
  const onboarding = blockers.filter((b) => !b.missing.includes("inactive")).map((b) => b.employee_name);
  const former = blockers.filter((b) => b.missing.includes("inactive")).map((b) => b.employee_name);
  const parts: string[] = [];
  if (onboarding.length > 0) {
    parts.push(
      `${joinList(onboarding)} ${onboarding.length === 1 ? "isn't" : "aren't"} in this payroll. ${onboarding.length === 1 ? "They haven't" : "They haven't"} finished onboarding.`,
    );
  }
  if (former.length > 0) {
    parts.push(`${joinList(former)} ${former.length === 1 ? "is" : "are"} left out because ${former.length === 1 ? "they're" : "they're"} no longer employed.`);
  }
  return parts.join(" ");
}

export function submitChecks(run: CheckInput): Check[] {
  const checks: Check[] = [];
  const n = run.timesheets_unapproved;
  if (n > 0) {
    checks.push({
      kind: "blocker",
      text: `${n === 1 ? "1 hourly timesheet isn't" : `${n} hourly timesheets aren't`} approved yet, so those hours aren't in this preview. Approve them, then recalculate.`,
    });
  }
  if (run.employee_count === 0) {
    checks.push({ kind: "blocker", text: "Nobody is ready to be paid yet, so this payroll can't be submitted." });
  }
  const leftOut = leftOutLine(run.blockers);
  if (leftOut) checks.push({ kind: "fyi", text: leftOut });
  if (n === 0) checks.push({ kind: "ok", text: "Every hourly timesheet is approved." });
  if (run.employee_count > 0) {
    checks.push({ kind: "ok", text: `${people(run.employee_count)} ${run.employee_count === 1 ? "is" : "are"} ready to be paid.` });
  }
  return checks;
}

// ---------------------------------------------------------------------------------------------
// Actions

/** Buttons C-08 draws, in order. approve / retry belong to the Approve panel (C-09). */
export type RunButton = "submit" | "return_to_draft" | "cancel";
const ORDER: readonly RunButton[] = ["submit", "return_to_draft", "cancel"];

export function runButtons(allowed: readonly RunAction[]): RunButton[] {
  return ORDER.filter((a) => allowed.includes(a));
}

/**
 * Recalculate is not a state transition, so it never appears in `allowed_actions`. The API allows
 * it for any staff member on a DRAFT run (POST /recalculate -> 409 `run_not_editable` otherwise),
 * and only regular runs can be rebuilt today (others return 501). Mirror exactly that rule.
 */
export function canRecalculate(run: { state: RunState; run_type: RunType }): boolean {
  return run.state === "draft" && run.run_type === "regular";
}

// ---------------------------------------------------------------------------------------------
// Errors in plain language. Every API error is {"detail": {"code", "message", ...}}.

const MESSAGES: Record<string, string> = {
  run_exists: "This pay period already has a payroll. Open it from the list instead.",
  pay_period_required: "Choose a pay period before starting payroll.",
  run_not_editable: "Only a draft payroll can be recalculated. Return it to draft first.",
  run_not_draft: "Only a draft payroll can be changed. Return it to draft first.",
  illegal_transition: "This payroll changed since you opened it, so that step isn't available anymore. The page now shows where it is.",
  empty_run: "Nobody is in this payroll yet, so it can't be submitted. Finish onboarding or approve timesheets, then recalculate.",
  separation_of_duties: "You submitted this payroll, so a different Admin has to approve it.",
  self_approval_forbidden: "You submitted this payroll, so a different Admin has to approve it.",
  past_cutoff: "The approval deadline for this pay period has passed. The paycheck may be late.",
  unapproved_timesheets: "Some hourly timesheets aren't approved yet. Approve them on Timesheets, then recalculate.",
  missing_tax_profile: "Someone in this run hasn't finished their tax withholding forms.",
  tax_unavailable: "We couldn't reach the tax calculator, so nothing changed. Try again in a minute.",
  payments_unavailable: "The payments provider isn't responding. Nothing was paid; try again shortly.",
  timesheet_locked: "These hours are locked because the payroll was submitted.",
  unauthorized: "Your session has ended. Sign in again to continue.",
};

// Generic codes whose API message is more specific than anything we could say here.
const FALLBACK_ONLY: Record<string, string> = {
  forbidden: "You don't have permission to do that.",
  not_found: "We couldn't find that payroll.",
  conflict: "That can't be done right now.",
};

export const GENERIC_ERROR = "Something went wrong. Try again.";

/** Turn anything an `$api` call throws into one plain sentence. Never returns a raw code. */
export function runErrorMessage(error: unknown): string {
  const detail = (error as { detail?: unknown } | null | undefined)?.detail;
  if (Array.isArray(detail)) return "Some fields need another look.";
  if (typeof detail !== "object" || detail === null) return GENERIC_ERROR;
  const d = detail as { code?: unknown; message?: unknown; task?: unknown };
  const code = typeof d.code === "string" ? d.code : undefined;
  const message = typeof d.message === "string" && d.message.trim() ? d.message : undefined;
  if (code === "not_implemented") {
    return typeof d.task === "string"
      ? `This part of Forté isn't built yet (task ${d.task}).`
      : "This part of Forté isn't built yet.";
  }
  if (code && MESSAGES[code]) return MESSAGES[code];
  if (message) return message; // API messages are written in plain language (app/errors.py).
  if (code && FALLBACK_ONLY[code]) return FALLBACK_ONLY[code];
  return GENERIC_ERROR;
}
