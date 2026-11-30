/**
 * Pure helpers for History and audit (C-11; design: Admin-History). No React and no `@/` value
 * imports so `npm test` (node --test) can load this file directly.
 *
 * Money is integer cents; keys ending in `_cents` inside audit before/after are formatted as
 * dollars. Audit times are shown in Pacific time (the company's pay calendar), never the browser's.
 */
import type { components } from "../../lib/api/schema";
import { formatCents } from "../../lib/money.ts";
import { RUN_TYPE_LABEL } from "../runs/run-format.ts";

type S = components["schemas"];
export type RunSummary = S["RunSummary"];
export type AuditEntry = S["AuditEntryOut"];

// ---------------------------------------------------------------------------------------------
// Tabs

export type HistoryTab = "runs" | "audit";

export const TABS: ReadonlyArray<{ id: HistoryTab; label: string }> = [
  { id: "runs", label: "Payroll" },
  { id: "audit", label: "Audit log" },
];

/**
 * The tab named by `?tab=`. Anything unknown falls back to the role's home tab: Admins start on
 * the runs, Payroll Managers (who only see their own audit entries) start on the audit log.
 */
export function parseTab(raw: string | null | undefined, role: string | null | undefined): HistoryTab {
  if (raw === "runs" || raw === "audit") return raw;
  return role === "payroll_manager" ? "audit" : "runs";
}

export function tabHref(tab: HistoryTab): string {
  return `/admin/history?tab=${tab}`;
}

/** Arrow / Home / End keys move between tabs (WAI-ARIA tabs pattern). Null = not a tab key. */
export function nextTab(current: HistoryTab, key: string): HistoryTab | null {
  const i = TABS.findIndex((t) => t.id === current);
  if (key === "ArrowRight") return TABS[(i + 1) % TABS.length].id;
  if (key === "ArrowLeft") return TABS[(i - 1 + TABS.length) % TABS.length].id;
  if (key === "Home") return TABS[0].id;
  if (key === "End") return TABS[TABS.length - 1].id;
  return null;
}

// ---------------------------------------------------------------------------------------------
// Payroll history

const MONTH_DAY = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" });

/** "2026-10-30" -> "Oct 30" (calendar date, formatted in UTC so the browser zone can't shift it). */
export function formatMonthDayShort(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return MONTH_DAY.format(new Date(Date.UTC(y, m - 1, d)));
}

/**
 * "Regular", "Off-cycle", or for a correction "Correction, Oct 30 paycheck" when the original run
 * is in the list (it always is for a paid original; the plain label covers the rest).
 */
export function runTypeLabel(run: Pick<RunSummary, "run_type" | "original_run_id">, all: readonly RunSummary[]): string {
  const base = RUN_TYPE_LABEL[run.run_type];
  if (run.run_type !== "correction" || !run.original_run_id) return base;
  const original = all.find((r) => r.id === run.original_run_id);
  return original ? `${base}, ${formatMonthDayShort(original.pay_date)} paycheck` : base;
}

/** Runs still moving through the lifecycle get the filled pill; settled ones are outlined. */
export function isOpenRunState(state: RunSummary["state"]): boolean {
  return state !== "paid" && state !== "cancelled";
}

export function runHref(id: string): string {
  return `/payroll/runs/${id}`;
}

// ---------------------------------------------------------------------------------------------
// Audit log

export type EntityFilter = { value: string; label: string };

/** Values are the API's `entity_type`s (api/app/audit.py callers). "" means no filter. */
export const ENTITY_FILTERS: readonly EntityFilter[] = [
  { value: "", label: "Everything" },
  { value: "payroll_run", label: "Payroll runs" },
  { value: "employee", label: "Employees" },
  { value: "timesheet", label: "Timesheets" },
  { value: "correction", label: "Corrections" },
  { value: "withholding", label: "Tax withholding" },
  { value: "bank_account", label: "Bank accounts" },
  { value: "membership", label: "Team and roles" },
  { value: "company", label: "Company" },
];

/** The `entity_type` query param for a select value; unknown or empty values send no filter. */
export function entityTypeParam(value: string): string | undefined {
  return ENTITY_FILTERS.some((f) => f.value === value && f.value !== "") ? value : undefined;
}

export function entityFilterLabel(value: string): string {
  return ENTITY_FILTERS.find((f) => f.value === value)?.label ?? ENTITY_FILTERS[0].label;
}

const ROLE_LABEL: Record<string, string> = {
  admin: "Admin",
  payroll_manager: "Payroll Manager",
  employee: "Employee",
};

export function actorName(entry: Pick<AuditEntry, "actor_name">): string {
  return entry.actor_name ?? "Forté (automatic)";
}

export function actorRoleLabel(entry: Pick<AuditEntry, "actor_role">): string | null {
  return entry.actor_role ? (ROLE_LABEL[entry.actor_role] ?? null) : null;
}

const DATE_PT = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  month: "short",
  day: "numeric",
  year: "numeric",
});
const TIME_PT = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  hour: "numeric",
  minute: "2-digit",
});

const DAY_PT = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  weekday: "short",
  month: "short",
  day: "numeric",
});

/** The Pacific calendar day an entry belongs to, as a group heading: "Mon, Nov 9". */
export function auditDay(iso: string): string {
  return DAY_PT.format(new Date(iso));
}

/** An ISO instant in Pacific time: { date: "Nov 9, 2026", time: "9:12 AM PT" }. */
export function formatAuditTime(iso: string): { date: string; time: string } {
  const at = new Date(iso);
  return { date: DATE_PT.format(at), time: `${TIME_PT.format(at)} PT` };
}

// --- before / after ---------------------------------------------------------------------------

export type DiffRow = { key: string; label: string; before: string | null; after: string | null; changed: boolean };

/** "pay_amount_cents" -> "Pay amount", "last4" -> "Last4". */
export function fieldLabel(key: string): string {
  const words = key.replace(/_cents$/, "").replace(/_/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : key;
}

/** One value as plain text. `*_cents` integers are money; nothing here is ever a float. */
export function formatValue(key: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "None";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return key.endsWith("_cents") && Number.isInteger(value) ? formatCents(value) : String(value);
  if (typeof value === "string") return value;
  return JSON.stringify(value);
}

type Bag = Record<string, unknown> | null | undefined;

/** Keys of `before` then new keys of `after`, in the order the API sent them. */
export function diffRows(before: Bag, after: Bag): DiffRow[] {
  const keys: string[] = [];
  for (const k of [...Object.keys(before ?? {}), ...Object.keys(after ?? {})]) {
    if (!keys.includes(k)) keys.push(k);
  }
  return keys.map((key) => {
    const b = before && key in before ? formatValue(key, before[key]) : null;
    const a = after && key in after ? formatValue(key, after[key]) : null;
    return { key, label: fieldLabel(key), before: b, after: a, changed: b !== a };
  });
}

/** Whether an entry has a real before/after difference to show (HA4: a sign-in has none). */
export function hasDetail(entry: Pick<AuditEntry, "before" | "after">): boolean {
  return diffRows(entry.before, entry.after).some((r) => r.changed);
}

/** Only the fields that changed; if nothing differs (a "revealed" style entry) show them all. */
export function visibleRows(rows: readonly DiffRow[]): DiffRow[] {
  const changed = rows.filter((r) => r.changed);
  return changed.length > 0 ? changed : [...rows];
}

/** Shown under the audit table when the API's page is full. */
export const AUDIT_LIMIT = 100;
