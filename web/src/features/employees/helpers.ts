/** Pure logic for the employees screen (C-05): pay text, readiness labels, search, form checks. */
import { formatCents, parseDollarsToCents } from "../../lib/money.ts";

/** Copied from MISSING_LABELS in api/app/services/readiness.py. Keep the two in sync. */
export const MISSING_LABELS: Record<string, string> = {
  personal_info: "Personal info (SSN, date of birth, address)",
  withholding: "Tax withholding (W-4 and DE 4)",
  bank_account: "Direct deposit",
  compensation: "Pay rate",
  inactive: "No longer employed",
};

export type PayType = "salary" | "hourly";

/** 2450 hourly -> "$24.50 an hour"; 7800000 salary -> "$78,000 a year"; no rate -> "No pay rate yet". */
export function formatPay(payType: PayType | null, amountCents: number | null): string {
  if (payType === null || amountCents === null) return "No pay rate yet";
  if (payType === "hourly") return `${formatCents(amountCents)} an hour`;
  const whole = amountCents % 100 === 0;
  const text = whole ? formatCents(amountCents).slice(0, -3) : formatCents(amountCents);
  return `${text} a year`;
}

/** Unknown keys fall back to the key so a new backend label is visible rather than silently lost. */
export function missingLabels(missing: string[]): string[] {
  return missing.map((key) => MISSING_LABELS[key] ?? key);
}

type Searchable = { name: string; email: string };

/** Case-insensitive; every word typed must appear in the name (or the email). Empty search keeps all. */
export function filterEmployees<T extends Searchable>(rows: T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return rows;
  return rows.filter((r) => {
    const hay = `${r.name} ${r.email}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export function statusLabel(
  status: "active" | "terminated",
  membership: "invited" | "active" | "former" | "removed" | null,
): string {
  if (status === "terminated") return "Former";
  if (membership === "invited") return "Invited";
  return "Active";
}

export type EmployeeForm = {
  firstName: string;
  lastName: string;
  email: string;
  jobTitle: string;
  hireDate: string;
  payType: PayType;
  amount: string;
};

export type EmployeeFormErrors = Partial<Record<keyof EmployeeForm, string>>;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function validateEmployeeForm(f: EmployeeForm): EmployeeFormErrors {
  const e: EmployeeFormErrors = {};
  if (!f.firstName.trim()) e.firstName = "Enter a first name.";
  if (!f.lastName.trim()) e.lastName = "Enter a last name.";
  if (!f.email.trim()) e.email = "Enter a work email.";
  else if (!EMAIL.test(f.email.trim())) e.email = "Enter an email like name@company.com.";
  if (!f.jobTitle.trim()) e.jobTitle = "Enter a job title.";
  if (!ISO_DATE.test(f.hireDate)) e.hireDate = "Pick a start date.";
  const cents = parseDollarsToCents(f.amount);
  if (f.amount.trim() === "") e.amount = f.payType === "hourly" ? "Enter an hourly rate." : "Enter a yearly salary.";
  else if (cents === null) e.amount = "Enter an amount like 1,234.50.";
  else if (cents <= 0) e.amount = "Pay must be more than $0.";
  return e;
}

/** Body for POST /api/employees. Call only after validateEmployeeForm returns no errors. */
export function toCreateBody(f: EmployeeForm) {
  const cents = parseDollarsToCents(f.amount);
  if (cents === null) throw new Error("invalid amount");
  return {
    first_name: f.firstName.trim(),
    last_name: f.lastName.trim(),
    email: f.email.trim(),
    job_title: f.jobTitle.trim(),
    hire_date: f.hireDate,
    compensation: { pay_type: f.payType, amount_cents: cents, effective_date: f.hireDate },
  };
}
