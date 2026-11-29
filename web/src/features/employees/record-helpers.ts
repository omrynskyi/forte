/**
 * Pure logic for the employee record (C-06): own-record check, pay history rows, change-pay and
 * end-employment forms, the California final-pay rule, and plain-language error messages.
 * No React here so `npm test` can cover it.
 */
import { parseDollarsToCents } from "../../lib/money.ts";
import { formatPay, MISSING_LABELS } from "./helpers.ts";
import type { PayType } from "./helpers.ts";

export type SeparationType = "involuntary" | "voluntary_with_notice" | "voluntary_without_notice";

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** "2026-11-13" -> a local Date at midnight (never `new Date("2026-11-13")`, which is UTC). */
function parseIso(iso: string): Date | null {
  const m = ISO_DATE.exec(iso);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3])
    ? d
    : null;
}

/** "2026-09-07" -> "Sep 7, 2026". Falls back to the raw text if it isn't a date. */
export function formatDate(iso: string): string {
  const d = parseIso(iso);
  return d ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : iso;
}

/** "2026-11-27" -> "Friday, Nov 27, 2026". */
export function formatLongDate(iso: string): string {
  const d = parseIso(iso);
  return d
    ? d.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", year: "numeric" })
    : iso;
}

/** Local "YYYY-MM-DD" for today. */
export function todayIso(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Add whole days to an ISO date, staying in local time so DST can't shift the day. */
export function addDays(iso: string, days: number): string {
  const d = parseIso(iso);
  if (!d) return iso;
  d.setDate(d.getDate() + days);
  return todayIso(d);
}

/** You can't change your own pay or end your own employment (EMP-3). Unknown ids are never "own". */
export function isOwnRecord(meEmployeeId: string | null | undefined, employeeId: string): boolean {
  return !!meEmployeeId && meEmployeeId === employeeId;
}

// ---------------------------------------------------------------------------------------------
// Pay history

export type CompensationRow = {
  id: string;
  pay_type: PayType;
  amount_cents: number;
  effective_date: string;
  set_by_name: string | null;
  is_current: boolean;
};

export type PayHistoryRow = {
  id: string;
  effective: string;
  pay: string;
  setBy: string;
  /** "current" for the rate in force, "scheduled" for a future change, none for older rates. */
  tag: "current" | "scheduled" | null;
};

/** The API already sorts newest first; we keep that order and only format. `today` is "YYYY-MM-DD". */
export function payHistoryRows(rows: CompensationRow[], today: string): PayHistoryRow[] {
  return rows.map((r) => ({
    id: r.id,
    effective: formatDate(r.effective_date),
    pay: formatPay(r.pay_type, r.amount_cents),
    setBy: r.set_by_name ?? "Forté",
    tag: r.is_current ? "current" : r.effective_date > today ? "scheduled" : null,
  }));
}

export type ChangePayForm = { payType: PayType; amount: string; effectiveDate: string };
export type ChangePayErrors = Partial<Record<keyof ChangePayForm, string>>;

export function validateChangePay(f: ChangePayForm): ChangePayErrors {
  const e: ChangePayErrors = {};
  const cents = parseDollarsToCents(f.amount);
  if (f.amount.trim() === "") e.amount = f.payType === "hourly" ? "Enter an hourly rate." : "Enter a yearly salary.";
  else if (cents === null) e.amount = "Enter an amount like 1,234.50.";
  else if (cents <= 0) e.amount = "Pay must be more than $0.";
  if (parseIso(f.effectiveDate) === null) e.effectiveDate = "Pick the date the new pay starts.";
  return e;
}

/** Body for POST /api/employees/{id}/compensations. Call only after validateChangePay is empty. */
export function toCompensationBody(f: ChangePayForm) {
  const cents = parseDollarsToCents(f.amount);
  if (cents === null) throw new Error("invalid amount");
  return { pay_type: f.payType, amount_cents: cents, effective_date: f.effectiveDate };
}

// ---------------------------------------------------------------------------------------------
// End employment

export const SEPARATION_OPTIONS: Array<{ value: SeparationType; label: string; hint: string }> = [
  {
    value: "involuntary",
    label: "We are letting them go",
    hint: "Final pay is due on their last day.",
  },
  {
    value: "voluntary_with_notice",
    label: "They are leaving, with 72 hours' notice or more",
    hint: "Final pay is due on their last day.",
  },
  {
    value: "voluntary_without_notice",
    label: "They are leaving, with less than 72 hours' notice",
    hint: "Final pay is due within 72 hours of their last day.",
  },
];

/**
 * CA Labor Code §§201-202, display only (D18). Keep in sync with DUE_DATE_RULES in
 * api/app/payroll/final_pay.py. After the request, the server's answer is what we show.
 */
export function finalPayDue(endDate: string, separation: SeparationType): { dueDate: string; rule: string } {
  switch (separation) {
    case "involuntary":
      return {
        dueDate: endDate,
        rule: "California requires final pay on the employee's last day when they are let go.",
      };
    case "voluntary_with_notice":
      return {
        dueDate: endDate,
        rule: "The employee gave at least 72 hours' notice, so California requires final pay on their last day.",
      };
    case "voluntary_without_notice":
      return {
        dueDate: addDays(endDate, 3),
        rule: "The employee quit without 72 hours' notice, so California requires final pay within 72 hours of their last day.",
      };
  }
}

export function separationLabel(type: SeparationType | null | undefined): string | null {
  if (!type) return null;
  return SEPARATION_OPTIONS.find((o) => o.value === type)?.label ?? null;
}

export type TerminateForm = { endDate: string; separation: SeparationType; reason: string };
export type TerminateErrors = Partial<Record<keyof TerminateForm, string>>;

export const REASON_MAX = 500;

export function validateTerminate(f: TerminateForm, hireDate: string): TerminateErrors {
  const e: TerminateErrors = {};
  if (parseIso(f.endDate) === null) e.endDate = "Pick their last day.";
  else if (f.endDate < hireDate) e.endDate = `The last day can't be before they started (${formatDate(hireDate)}).`;
  if (f.reason.length > REASON_MAX) e.reason = `Keep this under ${REASON_MAX} characters.`;
  return e;
}

/** Body for POST /api/employees/{id}/terminate. An empty reason is sent as null. */
export function toTerminateBody(f: TerminateForm) {
  const reason = f.reason.trim();
  return { end_date: f.endDate, separation_type: f.separation, reason: reason === "" ? null : reason };
}

// ---------------------------------------------------------------------------------------------
// Errors in plain language

type ApiErrorShape = { code?: string; message?: string; missing?: unknown };

function detailOf(error: unknown): ApiErrorShape {
  const detail = (error as { detail?: unknown } | null | undefined)?.detail;
  return typeof detail === "object" && detail !== null && !Array.isArray(detail) ? (detail as ApiErrorShape) : {};
}

function missingList(detail: ApiErrorShape): string {
  const keys = Array.isArray(detail.missing) ? detail.missing.map(String) : [];
  const labels = keys.map((k) => (MISSING_LABELS[k] ?? k).replace(/ \(.*\)$/, "").toLowerCase());
  return labels.join(" and ");
}

/** Change pay. A 403 (own record, or a role that can't) must read as a reason, not as a crash. */
export function changePayError(error: unknown): string {
  const d = detailOf(error);
  if (d.code === "own_compensation") return "You can't change your own pay. Ask another manager or an admin to do it.";
  if (d.code === "forbidden") return "You don't have permission to change pay. Ask an admin or payroll manager.";
  if (d.code === "not_found") return "We couldn't find this employee. Go back to the team list and try again.";
  return d.message ?? "We couldn't save the pay change. Try again.";
}

/** End employment. */
export function terminateError(error: unknown): string {
  const d = detailOf(error);
  switch (d.code) {
    case "own_employment":
      return "You can't end your own employment. Ask another manager or an admin to do it.";
    case "forbidden":
      return "You don't have permission to end employment. Ask an admin or payroll manager.";
    case "already_terminated":
      return "This employee's employment has already ended.";
    case "end_date_before_hire_date":
      return d.message ?? "The last day can't be before they started.";
    case "employee_not_ready": {
      const what = missingList(d);
      return what
        ? `Their final pay can't be sent yet because they still need ${what}. Nothing was changed.`
        : (d.message ?? "Their final pay can't be worked out yet. Nothing was changed.");
    }
    case "tax_unavailable":
      return "The tax service isn't answering right now. Nothing was changed. Try again in a minute.";
    case "not_found":
      return "We couldn't find this employee. Go back to the team list and try again.";
    default:
      return d.message ?? "We couldn't end employment. Nothing was changed. Try again.";
  }
}

/** Reveal. A 404 means they haven't entered it yet, which is normal and not an error to alarm over. */
export function revealError(error: unknown, what: string): string {
  const d = detailOf(error);
  if (d.code === "not_found") return `${what} hasn't been entered yet.`;
  if (d.code === "forbidden") return `You don't have permission to view the ${what.toLowerCase()}.`;
  return `We couldn't show the ${what.toLowerCase()}. Try again.`;
}

/** "Checking ending 6021" */
export function describeAccount(accountType: "checking" | "savings", last4: string): string {
  return `${accountType === "checking" ? "Checking" : "Savings"} ending ${last4}`;
}

const FILING: Record<string, string> = {
  single: "Single",
  married: "Married",
  married_jointly: "Married filing jointly",
  head_of_household: "Head of household",
};

/** "Federal: single. California: head of household." or null when withholding isn't set yet. */
export function describeWithholding(
  w: { fed_filing_status: string; ca_filing_status: string } | null | undefined,
): string | null {
  if (!w) return null;
  const fed = FILING[w.fed_filing_status] ?? w.fed_filing_status;
  const ca = FILING[w.ca_filing_status] ?? w.ca_filing_status;
  return `Federal: ${fed.toLowerCase()}. California: ${ca.toLowerCase()}.`;
}
