/**
 * D-03: pure logic for the onboarding wizard and the account page. No React, no fetching, so it is
 * unit-tested (helpers.test.ts). Money is integer cents (typed as dollars, parsed with
 * parseDollarsToCents); the API bodies are built here so the forms can't send floats.
 */
import { formatCents, parseDollarsToCents } from "../../lib/money.ts";

// ---------------------------------------------------------------- steps and resume

export type Step = 1 | 2 | 3;

export const STEP_PATHS: Record<Step, string> = {
  1: "/me/onboarding/address",
  2: "/me/onboarding/taxes",
  3: "/me/onboarding/deposit",
};

export type OnboardingFlags = { personal_info: boolean; withholding: boolean; bank_account: boolean };

/** First step the employee hasn't finished (from `/api/auth/me` -> onboarding), or null when done. */
export function firstIncompleteStep(onboarding: OnboardingFlags | null | undefined): Step | null {
  if (!onboarding) return 1;
  if (!onboarding.personal_info) return 1;
  if (!onboarding.withholding) return 2;
  if (!onboarding.bank_account) return 3;
  return null;
}

/**
 * May the employee be on `step` right now? Each step needs the ones before it. Going back to an
 * earlier finished step is always fine. Returns the step to send them to instead, or null if the
 * visit is fine.
 */
export function stepRedirect(step: Step, onboarding: OnboardingFlags | null | undefined): Step | null {
  const first = firstIncompleteStep(onboarding);
  if (first === null) return null; // everything done: all steps are editable
  return step > first ? first : null;
}

// ---------------------------------------------------------------- digits and formats

export function digitsOnly(input: string, max?: number): string {
  const d = input.replace(/\D/g, "");
  return max === undefined ? d : d.slice(0, max);
}

/** "123456789" -> "123-45-6789" as the user types (partial input stays partial). */
export function formatSsnInput(input: string): string {
  const d = digitsOnly(input, 9);
  if (d.length <= 3) return d;
  if (d.length <= 5) return `${d.slice(0, 3)}-${d.slice(3)}`;
  return `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}`;
}

export function validateSsn(input: string): string | undefined {
  const d = digitsOnly(input);
  if (d.length !== 9) return "Enter all nine digits of your SSN.";
  if (/[^\d-]/.test(input.trim())) return "Use digits only, like 123-45-6789.";
  return undefined;
}

export function validateZip(input: string): string | undefined {
  return /^\d{5}(-\d{4})?$/.test(input.trim()) ? undefined : "Enter a 5-digit ZIP code.";
}

export function validateRouting(input: string): string | undefined {
  return /^\d{9}$/.test(input.trim()) ? undefined : "A routing number is exactly 9 digits.";
}

export function validateAccountNumber(input: string): string | undefined {
  return /^\d{4,17}$/.test(input.trim()) ? undefined : "An account number is 4 to 17 digits.";
}

/** "YYYY-MM-DD" that is a real calendar date. */
function isIsoDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

export function validateDob(input: string, todayIso: string): string | undefined {
  if (!input) return "Enter your date of birth.";
  if (!isIsoDate(input)) return "Enter a real date.";
  if (input > todayIso) return "Date of birth can't be in the future.";
  if (input < "1900-01-01") return "Enter a real date.";
  return undefined;
}

// ---------------------------------------------------------------- step 1: personal info

export type PersonalForm = {
  firstName: string;
  lastName: string;
  dob: string;
  ssn: string;
  line1: string;
  line2: string;
  city: string;
  zip: string;
};
export type PersonalErrors = Partial<Record<keyof PersonalForm, string>>;

export function emptyPersonalForm(): PersonalForm {
  return { firstName: "", lastName: "", dob: "", ssn: "", line1: "", line2: "", city: "", zip: "" };
}

type ProfileLike = {
  first_name: string;
  last_name: string;
  dob: string | null;
  address: { line1: string; line2: string | null; city: string; zip: string } | null;
};

/** Prefill from the profile. The SSN is never sent back by the API, so it always starts empty. */
export function personalFormFromProfile(p: ProfileLike): PersonalForm {
  return {
    firstName: p.first_name,
    lastName: p.last_name,
    dob: p.dob ?? "",
    ssn: "",
    line1: p.address?.line1 ?? "",
    line2: p.address?.line2 ?? "",
    city: p.address?.city ?? "",
    zip: p.address?.zip ?? "",
  };
}

export function validatePersonal(form: PersonalForm, todayIso: string): PersonalErrors {
  const errors: PersonalErrors = {};
  if (!form.firstName.trim()) errors.firstName = "Enter your legal first name.";
  if (!form.lastName.trim()) errors.lastName = "Enter your legal last name.";
  const dob = validateDob(form.dob, todayIso);
  if (dob) errors.dob = dob;
  const ssn = validateSsn(form.ssn);
  if (ssn) errors.ssn = ssn;
  if (!form.line1.trim()) errors.line1 = "Enter your street address.";
  if (!form.city.trim()) errors.city = "Enter your city.";
  const zip = validateZip(form.zip);
  if (zip) errors.zip = zip;
  return errors;
}

export function toPersonalBody(form: PersonalForm) {
  const line2 = form.line2.trim();
  return {
    first_name: form.firstName.trim(),
    last_name: form.lastName.trim(),
    dob: form.dob,
    ssn: formatSsnInput(form.ssn), // the API takes 123-45-6789 or 123456789
    address: {
      line1: form.line1.trim(),
      line2: line2 === "" ? null : line2,
      city: form.city.trim(),
      state: "CA" as const,
      zip: form.zip.trim(),
    },
  };
}

/** Server error codes from PUT /api/me/personal that belong to one field. */
export function personalErrorField(code: string | undefined): "ssn" | "dob" | undefined {
  if (code === "invalid_ssn") return "ssn";
  if (code === "invalid_dob") return "dob";
  return undefined;
}

export function formatAddress(a: { line1: string; line2?: string | null; city: string; state: string; zip: string }): string {
  const street = a.line2 ? `${a.line1}, ${a.line2}` : a.line1;
  return `${street}, ${a.city}, ${a.state} ${a.zip}`;
}

export function maskedSsn(last4: string | null | undefined): string {
  return last4 ? `•••-••-${last4}` : "Not set";
}

// ---------------------------------------------------------------- step 2: withholding

export type FedStatus = "single" | "married_jointly" | "head_of_household";
export type CaStatus = "single" | "married" | "head_of_household";

export const FED_STATUS_LABELS: Record<FedStatus, string> = {
  single: "Single or married filing separately",
  married_jointly: "Married filing jointly",
  head_of_household: "Head of household",
};

export const CA_STATUS_LABELS: Record<CaStatus, string> = {
  single: "Single or married filing separately",
  married: "Married filing jointly",
  head_of_household: "Head of household",
};

/** The California status that matches a federal one (the DE 4 uses the same three choices). */
export function caStatusFor(fed: FedStatus): CaStatus {
  return fed === "married_jointly" ? "married" : fed;
}

export type WithholdingForm = {
  fedStatus: FedStatus;
  multipleJobs: boolean;
  dependents: string; // dollars as typed
  fedExtra: string;
  caStatus: CaStatus;
  caAllowances: string; // whole number as typed
  caExtra: string;
};
export type WithholdingErrors = Partial<Record<keyof WithholdingForm, string>>;

export const MAX_CA_ALLOWANCES = 20;

export function defaultWithholdingForm(): WithholdingForm {
  return {
    fedStatus: "single",
    multipleJobs: false,
    dependents: "0.00",
    fedExtra: "0.00",
    caStatus: "single",
    caAllowances: "0",
    caExtra: "0.00",
  };
}

type WithholdingLike = {
  fed_filing_status: FedStatus;
  fed_multiple_jobs: boolean;
  fed_dependents_cents: number;
  fed_extra_cents: number;
  ca_filing_status: CaStatus;
  ca_allowances: number;
  ca_extra_cents: number;
};

function dollars(cents: number): string {
  return formatCents(cents).replace("$", "");
}

export function withholdingFormFromProfile(w: WithholdingLike | null | undefined): WithholdingForm {
  if (!w) return defaultWithholdingForm();
  return {
    fedStatus: w.fed_filing_status,
    multipleJobs: w.fed_multiple_jobs,
    dependents: dollars(w.fed_dependents_cents),
    fedExtra: dollars(w.fed_extra_cents),
    caStatus: w.ca_filing_status,
    caAllowances: String(w.ca_allowances),
    caExtra: dollars(w.ca_extra_cents),
  };
}

/** Whole number 0..MAX_CA_ALLOWANCES, or null. */
export function parseAllowances(input: string): number | null {
  const s = input.trim();
  if (!/^\d{1,2}$/.test(s)) return null;
  const n = Number(s);
  return n <= MAX_CA_ALLOWANCES ? n : null;
}

/** Blank money means $0; anything typed must parse. */
function moneyOrZero(input: string): number | null {
  return input.trim() === "" ? 0 : parseDollarsToCents(input);
}

export function validateWithholding(form: WithholdingForm): WithholdingErrors {
  const errors: WithholdingErrors = {};
  const msg = "Enter an amount like 1,234.50.";
  if (moneyOrZero(form.dependents) === null) errors.dependents = msg;
  if (moneyOrZero(form.fedExtra) === null) errors.fedExtra = msg;
  if (moneyOrZero(form.caExtra) === null) errors.caExtra = msg;
  if (parseAllowances(form.caAllowances) === null) {
    errors.caAllowances = `Enter a whole number from 0 to ${MAX_CA_ALLOWANCES}.`;
  }
  return errors;
}

/** Call only after validateWithholding() returned no errors. */
export function toWithholdingBody(form: WithholdingForm) {
  return {
    fed_filing_status: form.fedStatus,
    fed_multiple_jobs: form.multipleJobs,
    fed_dependents_cents: moneyOrZero(form.dependents) ?? 0,
    fed_extra_cents: moneyOrZero(form.fedExtra) ?? 0,
    ca_filing_status: form.caStatus,
    ca_allowances: parseAllowances(form.caAllowances) ?? 0,
    ca_extra_cents: moneyOrZero(form.caExtra) ?? 0,
  };
}

/** One line for the account page: "Single · 2 allowances · extra $10.00 federal". */
/** The filing status as people say it ("Single"), not the form's legal wording (EA2). */
const FED_STATUS_SHORT: Record<FedStatus, string> = {
  single: "Single",
  married_jointly: "Married filing jointly",
  head_of_household: "Head of household",
};

/** "Single, no California allowances" — one plain line. */
export function withholdingSummary(w: WithholdingLike | null | undefined): string {
  if (!w) return "Not set";
  const parts: string[] = [FED_STATUS_SHORT[w.fed_filing_status]];
  if (w.fed_multiple_jobs) parts.push("more than one job");
  if (w.fed_dependents_cents > 0) parts.push(`${formatCents(w.fed_dependents_cents)} for dependents`);
  parts.push(
    w.ca_allowances === 0
      ? "no California allowances"
      : `${w.ca_allowances} California ${w.ca_allowances === 1 ? "allowance" : "allowances"}`,
  );
  const extra = w.fed_extra_cents + w.ca_extra_cents;
  if (extra > 0) parts.push(`${formatCents(extra)} extra per paycheck`);
  return parts.join(", ");
}

// ---------------------------------------------------------------- step 3: direct deposit

export type AccountType = "checking" | "savings";

export type BankForm = { routing: string; account: string; accountType: AccountType };
export type BankErrors = Partial<Record<keyof BankForm, string>>;

export function emptyBankForm(): BankForm {
  return { routing: "", account: "", accountType: "checking" };
}

export function validateBank(form: BankForm): BankErrors {
  const errors: BankErrors = {};
  const routing = validateRouting(form.routing);
  if (routing) errors.routing = routing;
  const account = validateAccountNumber(form.account);
  if (account) errors.account = account;
  return errors;
}

export function toBankBody(form: BankForm) {
  return {
    routing_number: form.routing.trim(),
    account_number: form.account.trim(),
    account_type: form.accountType,
  };
}

/**
 * Where to show a `bank_verification_failed` reason. The mock bank says "That routing number isn't
 * valid." for a bad ABA checksum and "The bank couldn't confirm this account." otherwise (D27).
 */
export function bankFailureField(reason: string): "routing" | "account" {
  return /routing/i.test(reason) ? "routing" : "account";
}

export function accountTypeLabel(t: AccountType | string): string {
  return t === "savings" ? "Savings" : "Checking";
}

/** "Checking ending 6021". */
export function depositLabel(account: { account_type: AccountType | string; account_last4: string } | null | undefined): string {
  return account ? `${accountTypeLabel(account.account_type)} ending ${account.account_last4}` : "No bank account yet";
}
