import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  companyFormFrom,
  digitsOnly,
  doneCount,
  emptyCompanyForm,
  emptyFundingForm,
  firstIncompleteStep,
  firstPeriod,
  formatCutoff,
  formatDay,
  formatEinInput,
  formatPeriodRange,
  hasErrors,
  isUnlocked,
  nextStep,
  resolveActiveStep,
  setupGuard,
  stepStatus,
  toCompanyCreate,
  toCompanyUpdate,
  toFundingBody,
  toInviteBody,
  toScheduleBody,
  validateAccountNumber,
  validateCompanyForm,
  validateEin,
  validateEmail,
  validateFirstPayDate,
  validateFundingForm,
  validateRouting,
  validateZip,
  visibleErrors,
} from "./helpers.ts";

const none = { company_profile: false, funding_account: false, pay_schedule: false, team_invited: false };

describe("EIN", () => {
  test("accepts XX-XXXXXXX and nine digits", () => {
    assert.equal(validateEin("84-1234567"), undefined);
    assert.equal(validateEin("841234567"), undefined);
    assert.equal(validateEin("  84-1234567 "), undefined);
  });
  test("rejects the wrong shape", () => {
    assert.ok(validateEin("84-123456"));
    assert.ok(validateEin("8-41234567"));
    assert.ok(validateEin("84-12345678"));
    assert.ok(validateEin("ab-1234567"));
  });
  test("blank is required for a new company and optional when editing", () => {
    assert.ok(validateEin(""));
    assert.equal(validateEin("", true), undefined);
    assert.ok(validateEin("12", true));
  });
  test("input formatting adds the hyphen and drops junk", () => {
    assert.equal(formatEinInput("841234567"), "84-1234567");
    assert.equal(formatEinInput("84"), "84");
    assert.equal(formatEinInput("841"), "84-1");
    assert.equal(formatEinInput("84-12a34567890"), "84-1234567");
  });
});

describe("ZIP", () => {
  test("accepts California ZIPs", () => {
    assert.equal(validateZip("95112"), undefined);
    assert.equal(validateZip("90001"), undefined);
    assert.equal(validateZip("94105-1234"), undefined);
  });
  test("rejects bad shapes", () => {
    assert.ok(validateZip(""));
    assert.ok(validateZip("9511"));
    assert.ok(validateZip("951123"));
    assert.ok(validateZip("9511a"));
  });
  test("rejects ZIPs outside California", () => {
    assert.match(validateZip("10001") ?? "", /California/);
    assert.match(validateZip("97201") ?? "", /California/);
  });
});

describe("bank account", () => {
  test("routing must be exactly nine digits", () => {
    assert.equal(validateRouting("110000000"), undefined);
    assert.ok(validateRouting(""));
    assert.ok(validateRouting("11000000"));
    assert.ok(validateRouting("1100000000"));
    assert.ok(validateRouting("11000000a"));
  });
  test("account number is 4 to 17 digits", () => {
    assert.equal(validateAccountNumber("12345678"), undefined);
    assert.ok(validateAccountNumber("123"));
    assert.ok(validateAccountNumber("123456789012345678"));
    assert.ok(validateAccountNumber("12-34"));
  });
  test("form errors and body", () => {
    const form = { ...emptyFundingForm(), routing: "110000000", account: "000123456789", type: "savings" as const };
    assert.equal(hasErrors(validateFundingForm(form)), false);
    assert.ok(hasErrors(validateFundingForm(emptyFundingForm())));
    assert.deepEqual(toFundingBody({ ...form, routing: " 110000000 " }), {
      routing_number: "110000000",
      account_number: "000123456789",
      account_type: "savings",
    });
  });
  test("digitsOnly strips and caps", () => {
    assert.equal(digitsOnly("11-00 0000 0x0", 9), "110000000");
    assert.equal(digitsOnly("12ab3"), "123");
  });
});

describe("first pay date and email", () => {
  test("weekday required", () => {
    assert.equal(validateFirstPayDate("2026-12-11"), undefined); // Friday
    assert.ok(validateFirstPayDate("2026-12-12")); // Saturday
    assert.ok(validateFirstPayDate("2026-12-13")); // Sunday
    assert.ok(validateFirstPayDate(""));
    assert.ok(validateFirstPayDate("2026-02-30"));
  });
  test("email", () => {
    assert.equal(validateEmail("ana@larkspurbakery.example"), undefined);
    assert.ok(validateEmail(""));
    assert.ok(validateEmail("ana@"));
    assert.ok(validateEmail("ana larkspur@x.com"));
  });
});

describe("company form", () => {
  const filled = {
    legalName: "Larkspur Bakery, Inc.",
    ein: "84-1234567",
    line1: "1180 Alder Street",
    line2: "",
    city: "San Jose",
    zip: "95112",
  };
  test("validates every field", () => {
    assert.equal(hasErrors(validateCompanyForm(filled, false)), false);
    const errors = validateCompanyForm(emptyCompanyForm(), false);
    for (const key of ["legalName", "ein", "line1", "city", "zip"] as const) assert.ok(errors[key], key);
  });
  test("existing company may leave the EIN blank", () => {
    assert.equal(validateCompanyForm({ ...filled, ein: "" }, true).ein, undefined);
    assert.ok(validateCompanyForm({ ...filled, ein: "" }, false).ein);
  });
  test("create body", () => {
    assert.deepEqual(toCompanyCreate({ ...filled, line2: "  " }), {
      legal_name: "Larkspur Bakery, Inc.",
      ein: "84-1234567",
      address: { line1: "1180 Alder Street", city: "San Jose", state: "CA", zip: "95112" },
    });
    assert.equal(toCompanyCreate({ ...filled, line2: "Suite 4" }).address.line2, "Suite 4");
  });
  test("update body only sends the EIN when one was typed", () => {
    assert.equal("ein" in toCompanyUpdate({ ...filled, ein: "" }), false);
    assert.equal(toCompanyUpdate(filled).ein, "84-1234567");
  });
  test("prefill from a saved company leaves the EIN blank", () => {
    const form = companyFormFrom({
      id: "c1",
      legal_name: "Larkspur Bakery, Inc.",
      ein_last4: "4567",
      address: { line1: "1180 Alder Street", line2: null, city: "San Jose", state: "CA", zip: "95112" },
      pay_schedule: null,
      first_pay_date: null,
      cutoff_lead_days: 2,
      funding_account: null,
      setup: { ...none, complete: false },
    });
    assert.equal(form.ein, "");
    assert.equal(form.line2, "");
    assert.equal(form.zip, "95112");
    assert.deepEqual(companyFormFrom(null), emptyCompanyForm());
  });
});

describe("visibleErrors", () => {
  const errors = { a: "bad a", b: "bad b", c: undefined };
  test("hides untouched fields until submit", () => {
    assert.deepEqual(visibleErrors(errors, new Set(["a"]), false), { a: "bad a" });
    assert.deepEqual(visibleErrors(errors, new Set<string>(), false), {});
    assert.deepEqual(visibleErrors(errors, new Set<string>(), true), { a: "bad a", b: "bad b" });
  });
});

describe("step progress", () => {
  test("no company: resume at the company step, nothing else open", () => {
    assert.equal(firstIncompleteStep(null), "company");
    assert.equal(doneCount(undefined), 0);
    assert.equal(isUnlocked(null, "company"), true);
    assert.equal(isUnlocked(null, "funding"), false);
  });
  test("resumes at the first incomplete step, not the last", () => {
    const setup = { ...none, company_profile: true, pay_schedule: true };
    assert.equal(firstIncompleteStep(setup), "funding");
    assert.equal(doneCount(setup), 2);
  });
  test("a step opens once all before it are done", () => {
    const setup = { ...none, company_profile: true, funding_account: true };
    assert.equal(isUnlocked(setup, "company"), true);
    assert.equal(isUnlocked(setup, "funding"), true);
    assert.equal(isUnlocked(setup, "schedule"), true);
    assert.equal(isUnlocked(setup, "invite"), false);
  });
  test("all done", () => {
    const setup = { company_profile: true, funding_account: true, pay_schedule: true, team_invited: true };
    assert.equal(firstIncompleteStep(setup), null);
    assert.equal(doneCount(setup), 4);
    assert.equal(resolveActiveStep(setup, null), "invite");
    assert.equal(resolveActiveStep(setup, "company"), "company");
  });
  test("a locked pick falls back to the resume step", () => {
    const setup = { ...none, company_profile: true };
    assert.equal(resolveActiveStep(setup, "invite"), "funding");
    assert.equal(resolveActiveStep(setup, "company"), "company");
    assert.equal(resolveActiveStep(setup, null), "funding");
  });
  test("status labels", () => {
    const setup = { ...none, company_profile: true };
    assert.equal(stepStatus(setup, "company", "funding"), "done");
    assert.equal(stepStatus(setup, "funding", "funding"), "current");
    assert.equal(stepStatus(setup, "schedule", "funding"), "todo");
    // An open step that is already done still says Done.
    assert.equal(stepStatus(setup, "company", "company"), "done");
  });
  test("nextStep", () => {
    assert.equal(nextStep("company"), "funding");
    assert.equal(nextStep("schedule"), "invite");
    assert.equal(nextStep("invite"), null);
  });
});

describe("pay schedule", () => {
  test("body is biweekly only", () => {
    assert.deepEqual(toScheduleBody({ firstPayDate: "2026-12-11", leadDays: 3 }), {
      schedule: "biweekly",
      first_pay_date: "2026-12-11",
      cutoff_lead_days: 3,
    });
  });
  const periods = [
    { id: "p0", start_date: "2026-10-12", end_date: "2026-10-25", pay_date: "2026-10-30", cutoff_at: "2026-10-29T00:00:00Z" },
    { id: "p1", start_date: "2026-10-26", end_date: "2026-11-08", pay_date: "2026-11-13", cutoff_at: "2026-11-12T01:00:00Z" },
    { id: "p2", start_date: "2026-11-09", end_date: "2026-11-22", pay_date: "2026-11-27", cutoff_at: "2026-11-26T01:00:00Z" },
  ];
  test("first period is the one paid on the first pay date", () => {
    assert.equal(firstPeriod(periods, "2026-11-13")?.id, "p1");
  });
  test("falls back to the earliest period on or after it", () => {
    assert.equal(firstPeriod(periods, "2026-11-14")?.id, "p2");
    assert.equal(firstPeriod(periods, "2027-01-01"), null);
    assert.equal(firstPeriod([], "2026-11-13"), null);
    assert.equal(firstPeriod(periods, null), null);
  });
  test("date text", () => {
    assert.equal(formatDay("2026-11-13"), "Fri, Nov 13, 2026");
    assert.equal(formatPeriodRange("2026-10-26", "2026-11-08"), "Oct 26 to Nov 8, 2026");
    // 2026-11-12 01:00 UTC is Wed Nov 11, 5:00 PM Pacific (PST)
    assert.equal(formatCutoff("2026-11-12T01:00:00Z"), "Wed, Nov 11, 5:00 PM PT");
    assert.equal(formatCutoff("nonsense"), "nonsense");
  });
});

describe("invite", () => {
  test("body trims the email", () => {
    assert.deepEqual(toInviteBody({ email: " ana@larkspurbakery.example ", role: "payroll_manager" }), {
      email: "ana@larkspurbakery.example",
      role: "payroll_manager",
    });
  });
});

describe("setupGuard", () => {
  test("no membership may create a company", () => {
    assert.deepEqual(setupGuard({ membership: null }, "/setup"), { kind: "ok" });
  });
  test("active admin may continue", () => {
    const membership = { id: "m", role: "admin", status: "active" } as const;
    assert.deepEqual(setupGuard({ membership }, "/admin"), { kind: "ok" });
  });
  test("everyone else goes home", () => {
    const pm = { id: "m", role: "payroll_manager", status: "active" } as const;
    assert.deepEqual(setupGuard({ membership: pm }, "/payroll"), { kind: "redirect", to: "/payroll" });
    const former = { id: "m", role: "admin", status: "former" } as const;
    assert.deepEqual(setupGuard({ membership: former }, "/me/former"), { kind: "redirect", to: "/me/former" });
  });
});
