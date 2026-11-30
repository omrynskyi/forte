/**
 * Pure logic for the company setup wizard (C-02, Journey 1): field checks, request bodies, step
 * progress and date text. No React, no alias imports, so `node --test` loads it directly.
 *
 * Four steps (D3 cut the fifth, "pay already made this year"): company, funding account, pay
 * schedule, invite a Payroll Manager. Biweekly is the only schedule (D23).
 */
import type { Schemas } from "../../lib/api/client.ts";

// --- Steps -----------------------------------------------------------------------------------

export type StepKey = "company" | "funding" | "schedule" | "invite";

export const STEPS: ReadonlyArray<{ key: StepKey; label: string }> = [
  { key: "company", label: "Your company" },
  { key: "funding", label: "Funding bank" },
  { key: "schedule", label: "Pay schedule" },
  { key: "invite", label: "Payroll Manager" },
];

type SetupFlags = Pick<
  Schemas["SetupChecklist"],
  "company_profile" | "funding_account" | "pay_schedule" | "team_invited"
>;

export type StepStatus = "done" | "current" | "todo";

/** Whether each step is finished. No company yet (`setup` null) means nothing is done. */
export function doneMap(setup: SetupFlags | null | undefined): Record<StepKey, boolean> {
  return {
    company: !!setup?.company_profile,
    funding: !!setup?.funding_account,
    schedule: !!setup?.pay_schedule,
    invite: !!setup?.team_invited,
  };
}

/** The step to resume at: the first one not done, or null when all four are. */
export function firstIncompleteStep(setup: SetupFlags | null | undefined): StepKey | null {
  const done = doneMap(setup);
  return STEPS.find((s) => !done[s.key])?.key ?? null;
}

export function doneCount(setup: SetupFlags | null | undefined): number {
  const done = doneMap(setup);
  return STEPS.filter((s) => done[s.key]).length;
}

/** A step opens once every step before it is done (so finished steps and the next one are open). */
export function isUnlocked(setup: SetupFlags | null | undefined, key: StepKey): boolean {
  const done = doneMap(setup);
  for (const s of STEPS) {
    if (s.key === key) return true;
    if (!done[s.key]) return false;
  }
  return false;
}

/** The step to show: the user's pick if it is open, else where they should resume. */
export function resolveActiveStep(setup: SetupFlags | null | undefined, picked: StepKey | null): StepKey {
  if (picked && isUnlocked(setup, picked)) return picked;
  return firstIncompleteStep(setup) ?? "invite";
}

/** A finished step says "Done" even while it's open, so the rail never contradicts its own count (S1). */
export function stepStatus(setup: SetupFlags | null | undefined, key: StepKey, active: StepKey): StepStatus {
  if (doneMap(setup)[key]) return "done";
  return key === active ? "current" : "todo";
}

export function nextStep(key: StepKey): StepKey | null {
  const i = STEPS.findIndex((s) => s.key === key);
  return STEPS[i + 1]?.key ?? null;
}

// --- Field checks (each returns an error message, or undefined when the value is fine) ---------

export function digitsOnly(value: string, max?: number): string {
  const digits = value.replace(/\D/g, "");
  return max === undefined ? digits : digits.slice(0, max);
}

/** "841234567" -> "84-1234567"; keeps what was typed so far ("841" -> "84-1"). */
export function formatEinInput(value: string): string {
  const d = digitsOnly(value, 9);
  return d.length > 2 ? `${d.slice(0, 2)}-${d.slice(2)}` : d;
}

export function validateLegalName(value: string): string | undefined {
  const v = value.trim();
  if (!v) return "Enter your company's legal name.";
  if (v.length < 2) return "The legal name needs at least two characters.";
  return undefined;
}

/** `XX-XXXXXXX` or nine digits. Blank is fine when `optional` (editing an existing company). */
export function validateEin(value: string, optional = false): string | undefined {
  const v = value.trim();
  if (!v) return optional ? undefined : "Enter your EIN, like 84-1234567.";
  if (!/^\d{2}-?\d{7}$/.test(v)) return "An EIN is nine digits, like 84-1234567.";
  return undefined;
}

export function validateRequired(value: string, message: string): string | undefined {
  return value.trim() ? undefined : message;
}

/** Five digits (or ZIP+4) inside California's range, 90001 to 96162. */
export function validateZip(value: string): string | undefined {
  const v = value.trim();
  if (!v) return "Enter a ZIP code.";
  if (!/^\d{5}(-\d{4})?$/.test(v)) return "A ZIP code is five digits, like 95112.";
  const n = Number(v.slice(0, 5));
  if (n < 90001 || n > 96162) return "Forté supports California addresses only. Enter a California ZIP code.";
  return undefined;
}

export function validateRouting(value: string): string | undefined {
  const v = value.trim();
  if (!v) return "Enter the nine-digit routing number.";
  if (!/^\d{9}$/.test(v)) return "A routing number is exactly nine digits.";
  return undefined;
}

export function validateAccountNumber(value: string): string | undefined {
  const v = value.trim();
  if (!v) return "Enter the account number.";
  if (!/^\d{4,17}$/.test(v)) return "An account number is four to seventeen digits.";
  return undefined;
}

export function validateEmail(value: string): string | undefined {
  const v = value.trim();
  if (!v) return "Enter an email address.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return "Enter a valid email address, like ana@example.com.";
  return undefined;
}

/** Real calendar date in "YYYY-MM-DD" form, as the date input reports it. */
export function parseIsoDate(iso: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) return null;
  return { y, m, d };
}

/** The server also checks the business-day lead time, and its message is shown if this passes. */
export function validateFirstPayDate(iso: string): string | undefined {
  if (!iso) return "Pick the first pay date.";
  const parts = parseIsoDate(iso);
  if (!parts) return "Enter a real date.";
  const weekday = new Date(Date.UTC(parts.y, parts.m - 1, parts.d)).getUTCDay();
  if (weekday === 0 || weekday === 6) return "Pay dates land on a weekday. Pick a Monday to Friday.";
  return undefined;
}

/** Only show an error once its field was left, or after the first submit attempt. */
export function visibleErrors<K extends string>(
  errors: Partial<Record<K, string>>,
  touched: ReadonlySet<K>,
  submitted: boolean,
): Partial<Record<K, string>> {
  const out: Partial<Record<K, string>> = {};
  for (const key of Object.keys(errors) as K[]) {
    if (errors[key] && (submitted || touched.has(key))) out[key] = errors[key];
  }
  return out;
}

export function hasErrors(errors: object): boolean {
  return Object.values(errors).some(Boolean);
}

// --- Company ---------------------------------------------------------------------------------

export type CompanyForm = {
  legalName: string;
  ein: string;
  line1: string;
  line2: string;
  city: string;
  zip: string;
};

export type CompanyFormErrors = Partial<Record<keyof CompanyForm, string>>;

export function emptyCompanyForm(): CompanyForm {
  return { legalName: "", ein: "", line1: "", line2: "", city: "", zip: "" };
}

/** Prefill from the saved company. The API never returns the EIN, only its last four digits. */
export function companyFormFrom(company: Schemas["CompanyOut"] | null | undefined): CompanyForm {
  if (!company) return emptyCompanyForm();
  return {
    legalName: company.legal_name,
    ein: "",
    line1: company.address.line1,
    line2: company.address.line2 ?? "",
    city: company.address.city,
    zip: company.address.zip,
  };
}

/** `exists`: the company is already saved, so a blank EIN means "keep the one on file". */
export function validateCompanyForm(form: CompanyForm, exists: boolean): CompanyFormErrors {
  return {
    legalName: validateLegalName(form.legalName),
    ein: validateEin(form.ein, exists),
    line1: validateRequired(form.line1, "Enter the street address."),
    city: validateRequired(form.city, "Enter the city."),
    zip: validateZip(form.zip),
  };
}

function addressBody(form: CompanyForm): Schemas["AddressIn"] {
  const line2 = form.line2.trim();
  return {
    line1: form.line1.trim(),
    ...(line2 ? { line2 } : {}),
    city: form.city.trim(),
    state: "CA",
    zip: form.zip.trim(),
  };
}

/** POST /api/companies (first time). */
export function toCompanyCreate(form: CompanyForm): Schemas["CompanyCreate"] {
  return { legal_name: form.legalName.trim(), ein: form.ein.trim(), address: addressBody(form) };
}

/** PATCH /api/company. The EIN is only sent when the Admin typed a new one. */
export function toCompanyUpdate(form: CompanyForm): Schemas["CompanyUpdate"] {
  const ein = form.ein.trim();
  return { legal_name: form.legalName.trim(), ...(ein ? { ein } : {}), address: addressBody(form) };
}

// --- Funding account -------------------------------------------------------------------------

export type FundingForm = { routing: string; account: string; type: Schemas["AccountType"] };
export type FundingFormErrors = Partial<Record<"routing" | "account", string>>;

export function emptyFundingForm(): FundingForm {
  return { routing: "", account: "", type: "checking" };
}

export function validateFundingForm(form: FundingForm): FundingFormErrors {
  return { routing: validateRouting(form.routing), account: validateAccountNumber(form.account) };
}

export function toFundingBody(form: FundingForm): Schemas["BankAccountIn"] {
  return {
    routing_number: form.routing.trim(),
    account_number: form.account.trim(),
    account_type: form.type,
  };
}

// --- Pay schedule ----------------------------------------------------------------------------

export type ScheduleForm = { firstPayDate: string; leadDays: number };
export type ScheduleFormErrors = Partial<Record<"firstPayDate", string>>;

export function scheduleFormFrom(company: Schemas["CompanyOut"] | null | undefined): ScheduleForm {
  return { firstPayDate: company?.first_pay_date ?? "", leadDays: company?.cutoff_lead_days ?? 2 };
}

export function validateScheduleForm(form: ScheduleForm): ScheduleFormErrors {
  return { firstPayDate: validateFirstPayDate(form.firstPayDate) };
}

export function toScheduleBody(form: ScheduleForm): Schemas["PayScheduleIn"] {
  return { schedule: "biweekly", first_pay_date: form.firstPayDate, cutoff_lead_days: form.leadDays };
}

export const LEAD_DAY_OPTIONS = [1, 2, 3].map((n) => ({
  value: String(n),
  label: `${n} business ${n === 1 ? "day" : "days"} before pay date`,
}));

/**
 * The pay period the first pay date belongs to. The schedule response lists periods oldest first,
 * so it is the one whose pay date matches, or failing that the earliest one on or after it.
 */
export function firstPeriod(
  periods: ReadonlyArray<Schemas["PayPeriodOut"]> | null | undefined,
  firstPayDate: string | null | undefined,
): Schemas["PayPeriodOut"] | null {
  if (!periods?.length || !firstPayDate) return null;
  const exact = periods.find((p) => p.pay_date === firstPayDate);
  if (exact) return exact;
  return periods.find((p) => p.pay_date >= firstPayDate) ?? null;
}

// --- Invite ----------------------------------------------------------------------------------

export type InviteRole = Schemas["InviteIn"]["role"];
export type InviteForm = { email: string; role: InviteRole };
export type InviteFormErrors = Partial<Record<"email", string>>;

export const INVITE_ROLES: ReadonlyArray<{ value: InviteRole; label: string; hint: string }> = [
  { value: "payroll_manager", label: "Payroll Manager", hint: "Prepares payroll. You still approve every run." },
  { value: "admin", label: "Admin", hint: "Full access, including approving payroll." },
];

export function validateInviteForm(form: InviteForm): InviteFormErrors {
  return { email: validateEmail(form.email) };
}

export function toInviteBody(form: InviteForm): Schemas["InviteIn"] {
  return { email: form.email.trim(), role: form.role };
}

export function roleLabel(role: string): string {
  switch (role) {
    case "admin":
      return "Admin";
    case "payroll_manager":
      return "Payroll Manager";
    case "employee":
      return "Employee";
    default:
      return role;
  }
}

// --- Dates -----------------------------------------------------------------------------------

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "2026-11-13" -> "Fri, Nov 13, 2026". Calendar math only, so the viewer's time zone never shifts it. */
export function formatDay(iso: string): string {
  const p = parseIsoDate(iso);
  if (!p) return iso;
  const weekday = WEEKDAYS[new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay()];
  return `${weekday}, ${MONTHS[p.m - 1]} ${p.d}, ${p.y}`;
}

/** "2026-10-26" -> "Oct 26" (a period edge, the year comes from the pay date). */
export function formatShortDay(iso: string): string {
  const p = parseIsoDate(iso);
  return p ? `${MONTHS[p.m - 1]} ${p.d}` : iso;
}

/** "Oct 26 to Nov 8, 2026". */
export function formatPeriodRange(startIso: string, endIso: string): string {
  const end = parseIsoDate(endIso);
  return `${formatShortDay(startIso)} to ${formatShortDay(endIso)}${end ? `, ${end.y}` : ""}`;
}

/** UTC instant -> "Wed, Nov 11, 5:00 PM PT" (the approval deadline is always shown in Pacific time). */
export function formatCutoff(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("weekday")}, ${get("month")} ${get("day")}, ${get("hour")}:${get("minute")} ${get("dayPeriod")} PT`;
}

// --- Page guard ------------------------------------------------------------------------------

type GuardMe = Pick<Schemas["MeOut"], "membership">;

/**
 * Who may use the wizard: a signed-in user with no company yet (they create it), or an active
 * Admin. Anyone else goes to `home` (the caller passes homePathFor(me)).
 */
export function setupGuard(me: GuardMe, home: string): { kind: "ok" } | { kind: "redirect"; to: string } {
  const m = me.membership;
  if (!m) return { kind: "ok" };
  if (m.role === "admin" && m.status === "active") return { kind: "ok" };
  return { kind: "redirect", to: home };
}
