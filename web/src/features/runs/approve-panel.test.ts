import assert from "node:assert/strict";
import { test } from "node:test";

import {
  approveBlocks,
  approveBlockText,
  approveErrorMessage,
  bankBreakdown,
  isInFlight,
  justSettled,
  POLL_INTERVAL_MS,
  pollInterval,
  processingSteps,
} from "./approve-panel-helpers.ts";

const totals = {
  net_cents: 1_091_097,
  employee_taxes_cents: 244_803,
  deductions_cents: 0,
  employer_taxes_cents: 102_197,
  company_cost_cents: 1_438_097,
};

const item = (ss: number, medicare: number, futa: number, sui: number, ett: number) => ({
  employer_taxes: {
    social_security_cents: ss,
    medicare_cents: medicare,
    futa_cents: futa,
    ca_sui_cents: sui,
    ca_ett_cents: ett,
  },
});

test("bank breakdown: net + withheld + employer taxes = company cost, in integer cents", () => {
  const b = bankBreakdown(totals);
  assert.equal(b.reconciles, true);
  assert.equal(b.totalCents, 1_438_097);
  assert.deepEqual(
    b.rows.map((r) => r.key),
    ["net", "withheld", "employer"],
  );
  assert.equal(
    b.rows.reduce((s, r) => s + r.cents, 0),
    b.totalCents,
  );
  assert.ok(b.rows.every((r) => Number.isInteger(r.cents)));
});

test("bank breakdown: deductions get their own row only when there are some", () => {
  const withDeductions = bankBreakdown({
    ...totals,
    net_cents: totals.net_cents - 5_000,
    deductions_cents: 5_000,
  });
  assert.equal(withDeductions.reconciles, true);
  assert.ok(withDeductions.rows.some((r) => r.key === "deductions" && r.cents === 5_000));
  assert.ok(!bankBreakdown(totals).rows.some((r) => r.key === "deductions"));
});

test("bank breakdown: employer tax detail shows only when it adds up to the employer total", () => {
  const items = [item(60_000, 14_000, 100, 20_000, 97), item(0, 0, 0, 0, 0)];
  const detailTotal = 60_000 + 14_000 + 100 + 20_000 + 97;
  const good = bankBreakdown({ ...totals, employer_taxes_cents: detailTotal, company_cost_cents: totals.net_cents + totals.employee_taxes_cents + detailTotal }, items);
  assert.deepEqual(
    good.rows.map((r) => r.key),
    ["net", "withheld", "ss", "medicare", "unemployment"],
  );
  assert.equal(good.rows.find((r) => r.key === "unemployment")?.cents, 20_197);
  assert.equal(good.reconciles, true);

  const mismatched = bankBreakdown(totals, items);
  assert.ok(mismatched.rows.some((r) => r.key === "employer"));
  assert.ok(!mismatched.rows.some((r) => r.key === "ss"));
});

test("bank breakdown flags totals that don't add up", () => {
  assert.equal(bankBreakdown({ ...totals, company_cost_cents: totals.company_cost_cents + 1 }).reconciles, false);
});

test("polling runs every second while approved or processing, and stops once settled", () => {
  assert.equal(POLL_INTERVAL_MS, 1000);
  assert.equal(pollInterval("approved"), 1000);
  assert.equal(pollInterval("processing"), 1000);
  for (const s of ["draft", "submitted", "paid", "failed", "cancelled"] as const) {
    assert.equal(pollInterval(s), false, s);
  }
  assert.equal(pollInterval(undefined), false);
  assert.equal(isInFlight("processing"), true);
  assert.equal(isInFlight("paid"), false);
});

test("a run settles only when an in-flight run lands on paid or failed", () => {
  assert.equal(justSettled("processing", "paid"), true);
  assert.equal(justSettled("processing", "failed"), true);
  assert.equal(justSettled("approved", "paid"), true);
  assert.equal(justSettled("processing", "processing"), false);
  assert.equal(justSettled("submitted", "approved"), false);
  assert.equal(justSettled("paid", "paid"), false); // opening an already-paid run is not a settle
  assert.equal(justSettled("failed", "processing"), false); // retry restarts the poll instead
  assert.equal(justSettled(undefined, "paid"), false);
});

test("processing steps move approved -> processing -> paid", () => {
  const status = (s: Parameters<typeof processingSteps>[0]) => processingSteps(s).map((x) => x.status);
  assert.deepEqual(status("approved"), ["current", "todo", "todo"]);
  assert.deepEqual(status("processing"), ["done", "current", "todo"]);
  assert.deepEqual(status("paid"), ["done", "done", "done"]);
});

const submitted = {
  state: "submitted" as const,
  allowed_actions: ["cancel"],
  submitted_by_name: "Isabel Moreno",
  at_risk: false,
};

test("approve is explained when you submitted the run (separation of duties)", () => {
  assert.deepEqual(approveBlocks(submitted, { display_name: "Isabel Moreno", email: "isabel@larkspur.example" }), [
    "separation_of_duties",
  ]);
  // The API names members without an employee record by email.
  assert.deepEqual(
    approveBlocks({ ...submitted, submitted_by_name: "isabel@larkspur.example" }, { display_name: "Isabel", email: "isabel@larkspur.example" }),
    ["separation_of_duties"],
  );
  assert.match(approveBlockText("separation_of_duties", { cutoff_at: null }).body, /different Admin|another Admin/);
});

test("approve is explained when the cutoff has passed", () => {
  const late = { ...submitted, submitted_by_name: "Ana Lindqvist", at_risk: true };
  assert.deepEqual(approveBlocks(late, { display_name: "Isabel Moreno", email: null }), ["past_cutoff"]);
  const text = approveBlockText("past_cutoff", { cutoff_at: "2026-11-12T01:00:00Z" });
  assert.match(text.title, /deadline/);
  assert.match(text.body, /Wed, Nov 11, 5:00 PM PT/);
});

test("both reasons can apply, and none is shown when approve is allowed or the run isn't submitted", () => {
  assert.deepEqual(
    approveBlocks({ ...submitted, at_risk: true }, { display_name: "Isabel Moreno" }),
    ["separation_of_duties", "past_cutoff"],
  );
  assert.deepEqual(approveBlocks({ ...submitted, allowed_actions: ["approve", "cancel"] }, { display_name: "Isabel Moreno" }), []);
  assert.deepEqual(approveBlocks({ ...submitted, state: "paid" }, { display_name: "Isabel Moreno" }), []);
  assert.deepEqual(approveBlocks(submitted, undefined), []);
});

test("API errors from approve become plain sentences", () => {
  assert.match(
    approveErrorMessage({ detail: { code: "separation_of_duties", message: "x" } }),
    /different Admin has to approve/,
  );
  const past = approveErrorMessage({
    detail: { code: "past_cutoff", message: "x", cutoff_at: "2026-11-12T01:00:00Z" },
  });
  assert.match(past, /deadline passed on Wed, Nov 11, 5:00 PM PT/);
  assert.match(approveErrorMessage({ detail: { code: "past_cutoff", message: "x" } }), /deadline passed, so/);
  assert.match(approveErrorMessage({ detail: { code: "payments_unavailable", message: "x" } }), /approval is saved/);
  assert.match(approveErrorMessage({ detail: { code: "illegal_transition", message: "x" } }), /changed since you opened it/);
  assert.equal(approveErrorMessage(undefined), "Something went wrong. Try again.");
});
