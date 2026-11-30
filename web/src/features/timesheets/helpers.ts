/**
 * Pure helpers for the timesheets review screen (C-07, TIME-2, design: Mgr-Timesheets). No React
 * and no `@/` imports so `npm test` (node --test) can load this file directly.
 *
 * Hours are integer minutes (D14); timesheet states are open -> approved / rejected -> locked. The
 * API decides what is allowed (app/routers/timesheets.py); these helpers only mirror it so the UI
 * never offers a button that is sure to fail.
 */
import type { components } from "../../lib/api/schema";
import { formatPeriod } from "../runs/run-format.ts";

type S = components["schemas"];
export type Timesheet = S["TimesheetOut"];
export type TimesheetStatus = S["TimesheetStatus"];
export type PayPeriod = S["PayPeriodOut"];
export type TimeEntry = S["TimeEntryOut"];

// ---------------------------------------------------------------------------------------------
// Dates (calendar dates are "YYYY-MM-DD"; do the math in UTC so no time zone can shift a day)

const DAY_MS = 86_400_000;

function utcMs(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function isoFromMs(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Today's calendar date in Pacific time (the API's clock), "YYYY-MM-DD". */
export function todayPacific(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Every date from start to end, inclusive. Empty when the range is backwards or longer than 62 days. */
export function daysInRange(start: string, end: string): string[] {
  const from = utcMs(start);
  const to = utcMs(end);
  if (Number.isNaN(from) || Number.isNaN(to) || to < from || (to - from) / DAY_MS > 62) return [];
  const days: string[] = [];
  for (let ms = from; ms <= to; ms += DAY_MS) days.push(isoFromMs(ms));
  return days;
}

/** The period's days in chunks of seven (a biweekly period is two weeks, D23). */
export function splitWeeks(days: readonly string[]): string[][] {
  const weeks: string[][] = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  return weeks;
}

const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...opts });
const WEEKDAY = fmt({ weekday: "short" });
const SHORT = fmt({ month: "short", day: "numeric" });
const LONG_DAY = fmt({ weekday: "long", month: "short", day: "numeric" });

/** "Mon" */
export function weekdayLabel(iso: string): string {
  return WEEKDAY.format(utcMs(iso));
}

/** "Oct 26" */
export function shortDate(iso: string): string {
  return SHORT.format(utcMs(iso));
}

/** "Monday, Oct 26" (screen readers get this on each day cell). */
export function longDay(iso: string): string {
  return LONG_DAY.format(utcMs(iso));
}

/** "Week of Oct 26" */
export function weekLabel(week: readonly string[]): string {
  return week.length ? `Week of ${shortDate(week[0])}` : "Week";
}

// ---------------------------------------------------------------------------------------------
// Pay periods

/** Same rule as the API: a regular run that is past draft has been submitted, so hours are locked. */
export function isPeriodLocked(period: Pick<PayPeriod, "regular_run_state"> | null | undefined): boolean {
  const state = period?.regular_run_state;
  return !!state && state !== "draft" && state !== "cancelled";
}

/** Periods that have started, newest first. A future period has no hours to review. */
export function reviewablePeriods(periods: readonly PayPeriod[], today: string): PayPeriod[] {
  return periods.filter((p) => p.start_date <= today).sort((a, b) => b.start_date.localeCompare(a.start_date));
}

/**
 * The period hourly employees are logging into: the earliest one that has started and isn't
 * submitted yet (mirrors services.timesheets.open_period). If every started period is already
 * submitted, the newest started one; if none has started, null.
 */
export function defaultPeriod(periods: readonly PayPeriod[], today: string): PayPeriod | null {
  const started = reviewablePeriods(periods, today).reverse(); // oldest first
  return started.find((p) => !isPeriodLocked(p)) ?? started[started.length - 1] ?? null;
}

/** "Oct 26 to Nov 8, 2026", with "(current)" on the open period. */
export function periodOptionLabel(period: PayPeriod, openId: string | null | undefined): string {
  const label = formatPeriod(period.start_date, period.end_date) ?? period.start_date;
  return period.id === openId ? `${label} (current)` : label;
}

/** "Oct 26 to Nov 8" for the page title (no year; the picker shows it). */
export function periodTitle(period: Pick<PayPeriod, "start_date" | "end_date">): string {
  return `${shortDate(period.start_date)} to ${shortDate(period.end_date)}`;
}

/** The plain-language reason a period is read-only, or null when hours can still be reviewed. */
export function lockReason(period: Pick<PayPeriod, "regular_run_state">): string | null {
  switch (period.regular_run_state) {
    case "submitted":
      return "Payroll for this period was submitted, so its hours are locked. Nobody can approve, reject or change them. To change hours, return the run to draft first.";
    case "approved":
    case "processing":
      return "Payroll for this period was approved, so its hours are locked. Nobody can approve, reject or change them. If hours are wrong, fix them with a correction run.";
    case "paid":
      return "Payroll for this period is paid, so its hours are locked. If hours are wrong, fix them with a correction run.";
    case "failed":
      return "Payroll for this period was approved but the payment failed, so its hours stay locked while you retry. Open the run to see what happened.";
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Hours

/** minutes by work date. */
export function minutesByDate(entries: readonly Pick<TimeEntry, "work_date" | "minutes">[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const e of entries) map.set(e.work_date, (map.get(e.work_date) ?? 0) + e.minutes);
  return map;
}

/** Minutes logged on the given days. */
export function totalForDays(byDate: ReadonlyMap<string, number>, days: readonly string[]): number {
  return days.reduce((sum, d) => sum + (byDate.get(d) ?? 0), 0);
}

/** Total minutes across sheets. */
export function sumMinutes(sheets: readonly Pick<Timesheet, "total_minutes">[]): number {
  return sheets.reduce((sum, s) => sum + s.total_minutes, 0);
}

// ---------------------------------------------------------------------------------------------
// Status and actions

export const STATUS_LABEL: Record<TimesheetStatus, string> = {
  open: "Needs approval",
  approved: "Approved",
  rejected: "Sent back",
  locked: "Locked",
};

/**
 * What the pill says. Once the period is locked an approved sheet is "Locked" (the API locks
 * approved sheets on submit), and a sheet that was never approved says so instead of "Needs approval".
 */
export function statusLabel(sheet: Pick<Timesheet, "status">, periodLocked: boolean): string {
  if (!periodLocked) return STATUS_LABEL[sheet.status];
  return sheet.status === "open" || sheet.status === "rejected" ? "Not approved" : STATUS_LABEL.locked;
}

/** Only a sheet waiting for a decision gets the filled (current) pill, like the design. */
export function needsDecision(sheet: Pick<Timesheet, "status">): boolean {
  return sheet.status === "open";
}

/** open | rejected -> approved (API: illegal_timesheet_transition otherwise). */
export function canApprove(sheet: Pick<Timesheet, "status">, periodLocked: boolean): boolean {
  return !periodLocked && (sheet.status === "open" || sheet.status === "rejected");
}

/** open | approved -> rejected. A rejected sheet is already with the employee. */
export function canReject(sheet: Pick<Timesheet, "status">, periodLocked: boolean): boolean {
  return !periodLocked && (sheet.status === "open" || sheet.status === "approved");
}

/** "2 of 3 timesheets still need approval." / "Every timesheet is approved." */
export function reviewSummary(sheets: readonly Pick<Timesheet, "status">[]): string {
  if (sheets.length === 0) return "";
  const waiting = sheets.filter((s) => s.status === "open" || s.status === "rejected").length;
  if (waiting === 0) return sheets.length === 1 ? "The timesheet is approved." : "Every timesheet is approved.";
  const noun = sheets.length === 1 ? "timesheet" : "timesheets";
  const verb = waiting === 1 ? "needs" : "need";
  return `${waiting} of ${sheets.length} ${noun} still ${verb} approval.`;
}

// ---------------------------------------------------------------------------------------------
// Reject note (required)

export const NOTE_REQUIRED_MESSAGE = "Tell them what to fix. They'll see this note.";
export const MAX_NOTE_LENGTH = 500;

export type NoteCheck = { kind: "ok"; note: string } | { kind: "invalid"; message: string };

export function checkRejectNote(input: string): NoteCheck {
  const note = input.trim();
  if (note === "") return { kind: "invalid", message: NOTE_REQUIRED_MESSAGE };
  if (note.length > MAX_NOTE_LENGTH) {
    return { kind: "invalid", message: `Keep the note under ${MAX_NOTE_LENGTH} characters.` };
  }
  return { kind: "ok", note };
}
