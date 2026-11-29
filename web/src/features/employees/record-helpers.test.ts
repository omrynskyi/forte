import assert from "node:assert/strict";
import { test } from "node:test";

import {
  addDays,
  changePayError,
  describeAccount,
  describeWithholding,
  finalPayDue,
  formatDate,
  formatLongDate,
  isOwnRecord,
  payHistoryRows,
  revealError,
  separationLabel,
  terminateError,
  toCompensationBody,
  toTerminateBody,
  validateChangePay,
  validateTerminate,
} from "./record-helpers.ts";

test("isOwnRecord", () => {
  assert.equal(isOwnRecord("e1", "e1"), true);
  assert.equal(isOwnRecord("e1", "e2"), false);
  assert.equal(isOwnRecord(null, "e1"), false);
  assert.equal(isOwnRecord(undefined, "e1"), false);
});

test("dates", () => {
  assert.equal(formatDate("2026-09-07"), "Sep 7, 2026");
  assert.equal(formatDate("nope"), "nope");
  assert.equal(formatLongDate("2026-11-27"), "Friday, Nov 27, 2026");
  assert.equal(addDays("2026-11-27", 3), "2026-11-30");
  assert.equal(addDays("2026-12-30", 3), "2027-01-02");
});

test("payHistoryRows formats cents and tags current / scheduled", () => {
  const rows = payHistoryRows(
    [
      { id: "c", pay_type: "hourly", amount_cents: 2550, effective_date: "2026-12-07", set_by_name: "Ana Lindqvist", is_current: false },
      { id: "b", pay_type: "hourly", amount_cents: 2450, effective_date: "2026-09-07", set_by_name: "Ana Lindqvist", is_current: true },
      { id: "a", pay_type: "salary", amount_cents: 7800000, effective_date: "2026-03-02", set_by_name: null, is_current: false },
    ],
    "2026-11-29",
  );
  assert.deepEqual(
    rows.map((r) => [r.effective, r.pay, r.setBy, r.tag]),
    [
      ["Dec 7, 2026", "$25.50 an hour", "Ana Lindqvist", "scheduled"],
      ["Sep 7, 2026", "$24.50 an hour", "Ana Lindqvist", "current"],
      ["Mar 2, 2026", "$78,000 a year", "Forté", null],
    ],
  );
});

test("validateChangePay and toCompensationBody send integer cents", () => {
  const ok = { payType: "hourly" as const, amount: "25.50", effectiveDate: "2026-12-07" };
  assert.deepEqual(validateChangePay(ok), {});
  assert.deepEqual(toCompensationBody(ok), { pay_type: "hourly", amount_cents: 2550, effective_date: "2026-12-07" });
  assert.deepEqual(toCompensationBody({ ...ok, payType: "salary", amount: "78,000" }), {
    pay_type: "salary",
    amount_cents: 7800000,
    effective_date: "2026-12-07",
  });
  assert.equal(validateChangePay({ ...ok, amount: "" }).amount, "Enter an hourly rate.");
  assert.equal(validateChangePay({ ...ok, payType: "salary", amount: "" }).amount, "Enter a yearly salary.");
  assert.equal(validateChangePay({ ...ok, amount: "0" }).amount, "Pay must be more than $0.");
  assert.equal(validateChangePay({ ...ok, amount: "12.345" }).amount, "Enter an amount like 1,234.50.");
  assert.ok(validateChangePay({ ...ok, effectiveDate: "" }).effectiveDate);
  assert.ok(validateChangePay({ ...ok, effectiveDate: "2026-02-31" }).effectiveDate);
});

test("finalPayDue follows CA Labor Code 201-202 (D18)", () => {
  assert.equal(finalPayDue("2026-11-27", "involuntary").dueDate, "2026-11-27");
  assert.equal(finalPayDue("2026-11-27", "voluntary_with_notice").dueDate, "2026-11-27");
  const quit = finalPayDue("2026-11-27", "voluntary_without_notice");
  assert.equal(quit.dueDate, "2026-11-30");
  assert.match(quit.rule, /72 hours/);
});

test("separationLabel", () => {
  assert.equal(separationLabel("involuntary"), "We are letting them go");
  assert.equal(separationLabel(null), null);
});

test("validateTerminate and toTerminateBody", () => {
  const f = { endDate: "2026-11-27", separation: "involuntary" as const, reason: "  " };
  assert.deepEqual(validateTerminate(f, "2026-03-02"), {});
  assert.deepEqual(toTerminateBody(f), { end_date: "2026-11-27", separation_type: "involuntary", reason: null });
  assert.equal(toTerminateBody({ ...f, reason: " Moving away " }).reason, "Moving away");
  assert.ok(validateTerminate({ ...f, endDate: "" }, "2026-03-02").endDate);
  assert.match(validateTerminate({ ...f, endDate: "2026-01-01" }, "2026-03-02").endDate ?? "", /Mar 2, 2026/);
  assert.ok(validateTerminate({ ...f, reason: "x".repeat(501) }, "2026-03-02").reason);
});

test("error messages are plain language, driven by the API's code", () => {
  assert.match(changePayError({ detail: { code: "own_compensation", message: "x" } }), /can't change your own pay/);
  assert.match(changePayError({ detail: { code: "forbidden", message: "x" } }), /permission/);
  assert.equal(changePayError({ detail: { code: "weird", message: "Server says no." } }), "Server says no.");
  assert.match(changePayError(undefined), /couldn't save/);

  assert.match(terminateError({ detail: { code: "own_employment" } }), /can't end your own employment/);
  assert.match(terminateError({ detail: { code: "already_terminated" } }), /already ended/);
  assert.match(terminateError({ detail: { code: "tax_unavailable" } }), /Nothing was changed/);
  assert.match(
    terminateError({ detail: { code: "employee_not_ready", missing: ["withholding", "bank_account"] } }),
    /need tax withholding and direct deposit/,
  );
  assert.match(terminateError({ detail: [] }), /couldn't end employment/);

  assert.equal(revealError({ detail: { code: "not_found" } }, "Social Security number"), "Social Security number hasn't been entered yet.");
  assert.match(revealError(undefined, "Bank account number"), /couldn't show the bank account number/);
});

test("describe helpers", () => {
  assert.equal(describeAccount("checking", "6021"), "Checking ending 6021");
  assert.equal(describeAccount("savings", "1234"), "Savings ending 1234");
  assert.equal(
    describeWithholding({ fed_filing_status: "married_jointly", ca_filing_status: "head_of_household" }),
    "Federal: married filing jointly. California: head of household.",
  );
  assert.equal(describeWithholding(null), null);
});
