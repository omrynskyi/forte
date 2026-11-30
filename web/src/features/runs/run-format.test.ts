import assert from "node:assert/strict";
import { test } from "node:test";

import { formatCents, formatHours } from "../../lib/money.ts";

import {
  blockerReason,
  canRecalculate,
  formatDate,
  formatLongDate,
  formatMonthDay,
  formatPeriod,
  GENERIC_ERROR,
  liveRunId,
  nextOpenPeriod,
  payBasis,
  runButtons,
  runErrorMessage,
  leftOutLine,
  submitChecks,
  sumItems,
  type PayPeriod,
  type RunItem,
} from "./run-format.ts";

test("dates never shift with the browser time zone", () => {
  assert.equal(formatDate("2026-11-13"), "Nov 13, 2026");
  assert.equal(formatLongDate("2026-11-13"), "Friday, Nov 13, 2026");
  assert.equal(formatMonthDay("2026-11-13"), "November 13");
  assert.equal(formatPeriod("2026-10-26", "2026-11-08"), "Oct 26 to Nov 8, 2026");
  assert.equal(formatPeriod("2026-12-21", "2027-01-03"), "Dec 21, 2026 to Jan 3, 2027");
  assert.equal(formatPeriod(null, "2026-11-08"), null);
});

function period(pay_date: string, state: string | null, id = pay_date): PayPeriod {
  return {
    id,
    start_date: "2026-01-01",
    end_date: "2026-01-14",
    pay_date,
    cutoff_at: `${pay_date}T01:00:00Z`,
    regular_run_id: state ? `run-${id}` : null,
    regular_run_state: state,
  };
}

test("nextOpenPeriod skips handled periods, like the dashboard", () => {
  const periods = [period("2026-11-27", null), period("2026-11-13", "paid"), period("2026-12-11", null)];
  assert.equal(nextOpenPeriod(periods)?.pay_date, "2026-11-27");
  assert.equal(nextOpenPeriod([period("2026-11-13", "processing"), period("2026-11-27", "draft")])?.pay_date, "2026-11-27");
  assert.equal(nextOpenPeriod([period("2026-11-13", "cancelled")])?.pay_date, "2026-11-13");
  assert.equal(nextOpenPeriod([period("2026-11-13", "paid")]), null);
  assert.equal(nextOpenPeriod([]), null);
});

test("liveRunId ignores cancelled runs", () => {
  assert.equal(liveRunId(period("2026-11-13", "draft", "a")), "run-a");
  assert.equal(liveRunId(period("2026-11-13", "cancelled", "a")), null);
  assert.equal(liveRunId(period("2026-11-13", null, "a")), null);
});

function item(over: Partial<RunItem>): RunItem {
  return {
    id: "i",
    employee_id: "e",
    employee_name: "Devon Park",
    is_caller: false,
    pay_type: "hourly",
    minutes: 4800,
    rate_cents: 2450,
    gross_cents: 196000,
    taxes: { fed_income_tax_cents: 0, social_security_cents: 0, medicare_cents: 0, ca_pit_cents: 0, ca_sdi_cents: 0 },
    employee_taxes_cents: 35917,
    net_cents: 160083,
    employer_taxes: { social_security_cents: 0, medicare_cents: 0, futa_cents: 0, ca_sui_cents: 0, ca_ett_cents: 0 },
    employer_cost_cents: 217000,
    memo: null,
    ...over,
  };
}

test("payBasis", () => {
  assert.equal(payBasis(item({}), formatCents, formatHours), "80.0 hours at $24.50");
  assert.equal(payBasis(item({ minutes: 4470, rate_cents: 2200 }), formatCents, formatHours), "74.5 hours at $22.00");
  assert.equal(payBasis(item({ pay_type: "salary", minutes: null }), formatCents, formatHours), "Salary");
});

test("sumItems stays in integer cents", () => {
  const t = sumItems([
    item({}),
    item({ gross_cents: 280000, net_cents: 228690, employer_cost_cents: 310000 }),
  ]);
  assert.deepEqual(t, { gross: 476000, withheld: 87227, net: 388773, employerCost: 527000 });
  assert.ok(Object.values(t).every(Number.isSafeInteger));
  assert.deepEqual(sumItems([]), { gross: 0, withheld: 0, net: 0, employerCost: 0 });
});

test("blocker reasons are plain sentences", () => {
  assert.equal(
    blockerReason({ employee_name: "Rosa Delgado", missing: ["bank_account", "compensation"] }),
    "Rosa Delgado is left out. They still need direct deposit and a pay rate.",
  );
  assert.equal(
    blockerReason({ employee_name: "Rosa Delgado", missing: ["personal_info", "withholding", "bank_account"] }),
    "Rosa Delgado is left out. They still need personal info (SSN, date of birth, address), tax withholding (W-4 and DE 4) and direct deposit.",
  );
  assert.equal(
    blockerReason({ employee_name: "Sam Ito", missing: ["inactive", "bank_account"] }),
    "Sam Ito is left out. They're no longer employed.",
  );
});

test("submitChecks: blocker first, one line for who's left out, then what's fine", () => {
  const ok = submitChecks({ timesheets_unapproved: 0, employee_count: 6, blockers: [] });
  assert.deepEqual(ok.map((c) => c.kind), ["ok", "ok"]);
  assert.equal(ok[1].text, "6 people are ready to be paid.");

  const bad = submitChecks({
    timesheets_unapproved: 2,
    employee_count: 0,
    blockers: [
      { employee_name: "Rosa Delgado", missing: ["withholding"] },
      { employee_name: "Sam Whitfield", missing: ["bank_account"] },
    ],
  });
  assert.deepEqual(bad.map((c) => c.kind), ["blocker", "blocker", "fyi"]);
  assert.match(bad[0].text, /^2 hourly timesheets aren't approved yet/);
  assert.match(bad[1].text, /can't be submitted/);
  assert.equal(bad[2].text, "Rosa Delgado and Sam Whitfield aren't in this payroll. They haven't finished onboarding.");
  assert.match(submitChecks({ timesheets_unapproved: 1, employee_count: 1, blockers: [] })[0].text, /^1 hourly timesheet isn't/);
});

test("leftOutLine", () => {
  assert.equal(leftOutLine([]), null);
  assert.equal(
    leftOutLine([{ employee_name: "Rosa Delgado", missing: ["bank_account"] }]),
    "Rosa Delgado isn't in this payroll. They haven't finished onboarding.",
  );
  assert.equal(
    leftOutLine([{ employee_name: "Jun Sato", missing: ["inactive"] }]),
    "Jun Sato is left out because they're no longer employed.",
  );
});

test("buttons come only from allowed_actions, in a fixed order", () => {
  assert.deepEqual(runButtons(["cancel", "submit"]), ["submit", "cancel"]);
  assert.deepEqual(runButtons(["return_to_draft", "approve", "cancel"]), ["return_to_draft", "cancel"]);
  assert.deepEqual(runButtons(["retry"]), []);
  assert.deepEqual(runButtons([]), []);
});

test("canRecalculate mirrors the API rule", () => {
  assert.equal(canRecalculate({ state: "draft", run_type: "regular" }), true);
  assert.equal(canRecalculate({ state: "submitted", run_type: "regular" }), false);
  assert.equal(canRecalculate({ state: "draft", run_type: "correction" }), false);
});

test("runErrorMessage never shows a raw code", () => {
  const err = (code: string, message?: string, extra: object = {}) => ({ detail: { code, message, ...extra } });
  assert.equal(
    runErrorMessage(err("separation_of_duties", "x")),
    "You submitted this payroll, so a different Admin has to approve it.",
  );
  assert.match(runErrorMessage(err("empty_run", "x")), /^Nobody is in this payroll yet/);
  assert.match(runErrorMessage(err("run_exists")), /already has a payroll/);
  assert.match(runErrorMessage(err("illegal_transition", "This payroll run is submitted, so it can't be submitted.")), /changed since you opened it/);
  assert.equal(runErrorMessage(err("not_implemented", "Not implemented yet.", { task: "A-11" })), "This part of Forté isn't built yet (task A-11).");
  // Unknown code: the API's own plain-language message.
  assert.equal(runErrorMessage(err("some_new_code", "Only an Admin can cancel a payroll run.")), "Only an Admin can cancel a payroll run.");
  // Generic codes prefer the specific API message, else a generic sentence.
  assert.equal(runErrorMessage(err("forbidden", "Only an Admin can cancel a payroll run.")), "Only an Admin can cancel a payroll run.");
  assert.equal(runErrorMessage(err("forbidden")), "You don't have permission to do that.");
  assert.equal(runErrorMessage(err("mystery_code")), GENERIC_ERROR);
  assert.equal(runErrorMessage({ detail: [{ loc: ["body"], msg: "x" }] }), "Some fields need another look.");
  assert.equal(runErrorMessage(new TypeError("Failed to fetch")), GENERIC_ERROR);
  assert.equal(runErrorMessage(undefined), GENERIC_ERROR);
});
