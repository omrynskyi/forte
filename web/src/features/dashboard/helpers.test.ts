import assert from "node:assert/strict";
import { test } from "node:test";

import {
  atRiskBanner,
  DASHBOARD_REFETCH,
  formatRelative,
  formatWhen,
  isHandled,
  notReadyLine,
  pageLead,
  pageTitle,
  runCta,
  runFigures,
  runStateNote,
  runStatusTitle,
  setupBanner,
  setupTodo,
  timesheetSummary,
  type Dashboard,
} from "./helpers.ts";

const ID = "11111111-1111-1111-1111-111111111111";
type Run = NonNullable<Dashboard["current_run"]>;

function run(state: Run["state"], extra: Partial<Run> = {}): Run {
  return {
    id: ID,
    state,
    pay_date: "2026-11-13",
    employee_count: 6,
    totals: {
      net_cents: 1091097,
      gross_cents: 1335900,
      employee_taxes_cents: 244803,
      deductions_cents: 0,
      employer_taxes_cents: 102196,
      company_cost_cents: 1438096,
    },
    submitted_at: "2026-11-09T17:12:00Z",
    approved_at: null,
    paid_at: null,
    at_risk: false,
    ...extra,
  } as Run;
}

const period = { pay_date: "2026-11-13" } as NonNullable<Dashboard["next_period"]>;
const FULL_SETUP = { company_profile: true, funding_account: true, pay_schedule: true, team_invited: true, complete: true };

test("refetches every 30 seconds and on window focus", () => {
  assert.equal(DASHBOARD_REFETCH.refetchInterval, 30_000);
  assert.equal(DASHBOARD_REFETCH.refetchOnWindowFocus, true);
});

test("run CTA follows the run state", () => {
  assert.deepEqual(runCta(null), { label: "Start payroll", href: "/payroll" });
  assert.deepEqual(runCta({ id: ID, state: "cancelled" }), { label: "Start payroll", href: "/payroll" });
  assert.deepEqual(runCta({ id: ID, state: "submitted" }), { label: "Review and approve", href: `/payroll/runs/${ID}` });
  for (const state of ["draft", "approved", "processing", "paid", "failed"] as const) {
    assert.deepEqual(runCta({ id: ID, state }), { label: "Open payroll", href: `/payroll/runs/${ID}` });
  }
});

test("approved, processing and paid count as handled", () => {
  for (const s of ["approved", "processing", "paid"] as const) assert.equal(isHandled(s), true);
  for (const s of ["draft", "submitted", "failed", "cancelled", null, undefined] as const) assert.equal(isHandled(s), false);
});

test("title and lead: the deadline is the fact", () => {
  const cutoff_at = "2026-11-12T01:00:00Z"; // Wed, Nov 11, 5:00 PM PT
  assert.equal(pageTitle({ next_period: period }), "Payroll for Friday, Nov 13");
  assert.equal(pageTitle({ next_period: null }), "Payroll");
  const submitted = pageLead({ next_period: period, current_run: run("submitted"), at_risk: false, cutoff_at });
  assert.deepEqual(submitted, { before: "It's waiting for you. Approve by ", fact: "Wed, Nov 11, 5:00 PM PT", after: "." });
  const none = pageLead({ next_period: period, current_run: null, at_risk: false, cutoff_at });
  assert.equal(none.fact, "Wed, Nov 11, 5:00 PM PT");
  assert.match(none.after, /Start the payroll/);
  assert.equal(pageLead({ next_period: period, current_run: run("paid"), at_risk: false, cutoff_at }).fact, "Friday, Nov 13");
  assert.match(pageLead({ next_period: period, current_run: run("draft"), at_risk: true, cutoff_at }).before, /cutoff has passed/);
  assert.match(pageLead({ next_period: null, current_run: null, at_risk: false, cutoff_at: null }).before, /No pay period/);
});

test("run status title and note say where the run is in words", () => {
  assert.equal(runStatusTitle(null), "Not started yet");
  assert.equal(runStatusTitle(run("submitted")), "Waiting for your approval");
  assert.match(runStateNote(null, formatWhen), /hasn't been started/);
  assert.equal(runStateNote(run("submitted"), () => "Nov 9, 9:12 AM"), "Submitted Nov 9, 9:12 AM. Hours are locked. 6 people.");
  assert.match(runStateNote(run("draft"), formatWhen), /submits it/);
  assert.match(runStateNote(run("processing"), formatWhen), /on the way/);
});

test("at-risk banner only when the API says so", () => {
  assert.equal(atRiskBanner({ at_risk: false, current_run: null }), null);
  const none = atRiskBanner({ at_risk: true, current_run: null });
  assert.equal(none?.title, "At risk of a late paycheck");
  assert.match(none?.body ?? "", /hasn't been started/);
  assert.match(atRiskBanner({ at_risk: true, current_run: run("draft") })?.body ?? "", /still a draft/);
  assert.match(atRiskBanner({ at_risk: true, current_run: run("submitted") })?.body ?? "", /isn't approved/);
});

test("setup banner lists what is left", () => {
  assert.equal(setupBanner({ setup_complete: true, setup: FULL_SETUP }), null);
  const setup = { ...FULL_SETUP, funding_account: false, team_invited: false, complete: false };
  assert.deepEqual(setupTodo(setup), ["Funding account", "Invite your team"]);
  assert.match(setupBanner({ setup_complete: false, setup })?.body ?? "", /Still to do: Funding account, Invite your team\./);
});

test("run figures are integer cents from the run totals", () => {
  assert.equal(runFigures(null), null);
  assert.equal(runFigures(run("cancelled")), null);
  assert.deepEqual(runFigures(run("submitted")), { cost: 1438096, net: 1091097, withheld: 244803, employerTaxes: 102196 });
});

test("timesheet summary", () => {
  assert.equal(timesheetSummary({ hourly_employees: 0, approved: 0, open: 0, rejected: 0 }).tone, "none");
  assert.deepEqual(timesheetSummary({ hourly_employees: 3, approved: 3, open: 0, rejected: 0 }), {
    tone: "done",
    text: "All 3 hourly timesheets are approved.",
  });
  assert.equal(timesheetSummary({ hourly_employees: 1, approved: 1, open: 0, rejected: 0 }).text, "The 1 hourly timesheet is approved.");
  assert.deepEqual(timesheetSummary({ hourly_employees: 4, approved: 2, open: 1, rejected: 1 }), {
    tone: "waiting",
    text: "2 of 4 approved, 1 waiting for approval, 1 sent back.",
  });
});

test("not-ready is one line of names", () => {
  const b = (n: string) => ({ employee_id: n, employee_name: n, missing: ["bank_account"] });
  assert.equal(notReadyLine([]), null);
  assert.equal(notReadyLine([b("Rosa Delgado")]), "Rosa Delgado can't be paid yet.");
  assert.equal(notReadyLine([b("Rosa Delgado"), b("Sam Whitfield")]), "Rosa Delgado and Sam Whitfield can't be paid yet.");
  assert.equal(notReadyLine([b("A"), b("B"), b("C"), b("D"), b("E")]), "A, B, C and 2 more can't be paid yet.");
});

test("relative times", () => {
  const now = Date.parse("2026-11-29T20:00:00Z");
  assert.equal(formatRelative("2026-11-29T19:59:40Z", now), "Just now");
  assert.equal(formatRelative("2026-11-29T19:48:00Z", now), "12 min ago");
  assert.equal(formatRelative("2026-11-29T17:00:00Z", now), "3 h ago");
  assert.equal(formatRelative("2026-11-28T17:00:00Z", now), "Yesterday");
  assert.equal(formatRelative("2026-11-20T17:00:00Z", now), "Nov 20");
});

test("activity times are Pacific", () => {
  assert.equal(formatWhen("2026-11-09T17:12:00Z"), "Nov 9, 9:12 AM");
});
