/**
 * D-04. Pure helpers for the phone "Log hours" screen (no React, so they are unit-tested).
 * Hours are typed per day ("7.5" or "7:30") and stored as integer minutes (D14). There are no
 * start/end times and no overtime on this screen (docs/DESIGN_NOTES.md).
 */
import { parseIsoDate } from "../home/dates.ts";
import { formatHours, parseHoursToMinutes } from "../../lib/money.ts";

export const MAX_DAY_MINUTES = 24 * 60;

export const INVALID_HOURS_MESSAGE = "Enter hours like 7.5 or 7:30, up to 24 hours.";

export type DayHours = { kind: "empty" } | { kind: "ok"; minutes: number } | { kind: "invalid"; message: string };

/** What someone typed for one day. Blank means "no hours" (0 minutes). */
export function parseDayHours(input: string): DayHours {
  let s = input.trim();
  if (s === "") return { kind: "empty" };
  // Be forgiving about the shapes people actually type: ".5" and "7." are fine.
  if (/^\.\d{1,2}$/.test(s)) s = `0${s}`;
  if (/^\d{1,2}\.$/.test(s)) s = s.slice(0, -1);
  const minutes = parseHoursToMinutes(s);
  if (minutes === null || minutes > MAX_DAY_MINUTES) return { kind: "invalid", message: INVALID_HOURS_MESSAGE };
  return { kind: "ok", minutes };
}

/** Minutes for a draft, or null when it is invalid. Blank is 0. */
export function draftMinutes(input: string): number | null {
  const p = parseDayHours(input);
  return p.kind === "empty" ? 0 : p.kind === "ok" ? p.minutes : null;
}

/** 450 -> "7.5". 0 -> "" (an empty box, not "0.0"). */
export function minutesToDraft(minutes: number): string {
  return minutes > 0 ? formatHours(minutes) : "";
}

// ---- Days ----------------------------------------------------------------

function isoOf(d: Date): string {
  const y = String(d.getFullYear()).padStart(4, "0");
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Today's calendar date in the company's time zone (always Pacific, same as the API), "YYYY-MM-DD". */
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

/** Every date from the period's start to its end, but never past today (future days aren't loggable). */
export function periodDays(start: string, end: string, today: string): string[] {
  const from = parseIsoDate(start);
  const to = parseIsoDate(end);
  if (!from || !to) return [];
  const last = end < today ? end : today;
  const days: string[] = [];
  const cursor = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  for (let guard = 0; guard < 62; guard += 1) {
    const iso = isoOf(cursor);
    if (iso > last) break;
    days.push(iso);
    cursor.setDate(cursor.getDate() + 1);
  }
  return days;
}

/** "Mon, Nov 9" */
export function formatDayLabel(iso: string): string {
  const d = parseIsoDate(iso);
  return d ? d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) : iso;
}

/** "Nov 9 to Nov 22" */
export function formatPeriodRange(start: string, end: string): string {
  const fmt = (iso: string) => {
    const d = parseIsoDate(iso);
    return d ? d.toLocaleDateString("en-US", { month: "short", day: "numeric" }) : iso;
  };
  return `${fmt(start)} to ${fmt(end)}`;
}

// ---- Drafts and totals -----------------------------------------------------

export type SavedEntry = { work_date: string; minutes: number };
export type Drafts = Record<string, string>;

function savedByDate(entries: readonly SavedEntry[]): Map<string, number> {
  return new Map(entries.map((e) => [e.work_date, e.minutes]));
}

/** One text box per day, filled from what is already saved. */
export function buildDrafts(days: readonly string[], entries: readonly SavedEntry[]): Drafts {
  const saved = savedByDate(entries);
  return Object.fromEntries(days.map((d) => [d, minutesToDraft(saved.get(d) ?? 0)]));
}

/** The live total in the header. A box that doesn't parse yet keeps its last saved value. */
export function totalMinutes(days: readonly string[], drafts: Drafts, entries: readonly SavedEntry[]): number {
  const saved = savedByDate(entries);
  let total = 0;
  for (const d of days) total += draftMinutes(drafts[d] ?? "") ?? saved.get(d) ?? 0;
  return total;
}

/** Plain-language errors keyed by date, for every box that doesn't parse. */
export function draftErrors(days: readonly string[], drafts: Drafts): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const d of days) {
    const p = parseDayHours(drafts[d] ?? "");
    if (p.kind === "invalid") errors[d] = p.message;
  }
  return errors;
}

export type SavePlan =
  | { kind: "nothing" }
  | { kind: "invalid"; errors: Record<string, string> }
  | { kind: "save"; entries: { work_date: string; minutes: number }[] };

/**
 * What to send. Only days whose value changed go in the request (minutes 0 deletes a day). For a
 * rejected sheet ("resubmit") every day that has hours goes in, so saving always sends it back to
 * the manager even if the employee only re-checked the numbers.
 */
export function planSave(
  days: readonly string[],
  drafts: Drafts,
  entries: readonly SavedEntry[],
  resubmit = false,
): SavePlan {
  const errors = draftErrors(days, drafts);
  if (Object.keys(errors).length > 0) return { kind: "invalid", errors };
  const saved = savedByDate(entries);
  const out: { work_date: string; minutes: number }[] = [];
  for (const d of days) {
    const now = draftMinutes(drafts[d] ?? "") ?? 0;
    const before = saved.get(d) ?? 0;
    if (now !== before || (resubmit && now > 0)) out.push({ work_date: d, minutes: now });
  }
  return out.length === 0 ? { kind: "nothing" } : { kind: "save", entries: out };
}

/** True when any box differs from what is saved. */
export function hasChanges(days: readonly string[], drafts: Drafts, entries: readonly SavedEntry[]): boolean {
  const saved = savedByDate(entries);
  return days.some((d) => {
    const now = draftMinutes(drafts[d] ?? "");
    return now !== null && now !== (saved.get(d) ?? 0);
  });
}

// ---- Status ----------------------------------------------------------------

export type TimesheetStatus = "open" | "approved" | "rejected" | "locked";

export type StatusNotice = {
  tone: "info" | "warning";
  title: string;
  body: string;
  /** The manager's own words, shown as a quote. */
  note?: string;
};

/** The banner for a timesheet. Null for a plain open, editable sheet. */
export function statusNotice(
  status: TimesheetStatus,
  editable: boolean,
  reviewNote: string | null,
  reviewedBy: string | null,
): StatusNotice | null {
  const note = reviewNote?.trim() || undefined;
  const who = reviewedBy ? `${reviewedBy} ` : "Your manager ";
  switch (status) {
    case "approved":
      return {
        tone: "info",
        title: reviewedBy ? `Approved by ${reviewedBy}` : "Approved",
        body: "Payroll will use these hours, so they can't be changed now.",
        note,
      };
    case "rejected":
      return {
        tone: "warning",
        title: "Your manager sent these hours back",
        body: `${who}asked for a fix. Update the hours below, then save to send them again.`,
        note,
      };
    case "locked":
      return {
        tone: "info",
        title: "Locked",
        body: "Payroll was submitted for this period, so hours can't change. Tell your manager if something is wrong.",
      };
    default:
      return editable
        ? null
        : { tone: "info", title: "Read only", body: "You can't change these hours right now." };
  }
}
