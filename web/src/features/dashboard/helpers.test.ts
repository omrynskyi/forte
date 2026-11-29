import assert from "node:assert/strict";
import { test } from "node:test";

import {
  atRiskBanner,
  DASHBOARD_REFETCH,
  formatWhen,
  isHandled,
  netPaySummary,
  notReadyLines,
  pageLead,
  pageTitle,
  runCta,
  runStateNote,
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
    totals: { net_cents: 1091097, gross_cents: 1335900 },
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
  assert.deepEqual(runCta(null), { label: "Create run", href: "/payroll" });
  assert.deepEqual(runCta({ id: ID, state: "cancelled" }), { label: "Create run", href: "/payroll" });
  assert.deepEqual(runCta({ id: ID, state: "submitted" }), { label: "Review and approve", href: `/payroll/runs/${ID}` });
  for (const state of ["draft", "approved", "processing", "paid", "failed"] as const) {
    assert.deepEqual(runCta({ id: ID, state }), { label: "View", href: `/payroll/runs/${ID}` });
  }
});

test("approved, processing and paid count as handled", () => {
  for (const s of ["approved", "processing", "paid"] as const) assert.equal(isHandled(s), true);
  for (const s of ["draft", "submitted", "failed", "cancelled", null, undefined] as const) assert.equal(isHandled(s), false);
});

test("title and lead", () => {
  assert.equal(pageTitle({ next_period: period }), "Payroll for November 13");
  assert.equal(pageTitle({ next_period: null }), "Payroll");
  assert.match(pageLead({ next_period: period, current_run: run("submitted"), at_risk: false }), /paid on Friday, Nov 13\. The run is prepared/);
  assert.match(pageLead({ next_period: period, current_run: null, at_risk: false }), /Create the run/);
  assert.match(pageLead({ next_period: period, current_run: run("draft"), at_risk: true }), /cutoff has passed/);
  assert.match(pageLead({ next_period: null, current_run: null, at_risk: false }), /No pay period/);
});

test("run state note", () => {
  assert.match(runStateNote(null, formatWhen), /hasn't been started/);
  assert.match(runStateNote(run("submitted"), () => "Nov 9, 9:12 AM"), /^Submitted on Nov 9, 9:12 AM\. Hours are locked\.$/);
  assert.match(runStateNote(run("draft"), formatWhen), /draft/);
  assert.match(runStateNote(run("processing"), formatWhen), /on the way/);
});

test("at-risk banner only when the API says so", () => {
  assert.equal(atRiskBanner({ at_risk: false, current_run: null }), null);
  const none = atRiskBanner({ at_risk: true, current_run: null });
  assert.equal(none?.title, "At risk of a late paycheck");
  assert.match(none?.body ?? "", /hasn't been created/);
  assert.match(atRiskBanner({ at_risk: true, current_run: run("draft") })?.body ?? "", /still a draft/);
  assert.match(atRiskBanner({ at_risk: true, current_run: run("submitted") })?.body ?? "", /isn't approved/);
});

test("setup banner lists what is left", () => {
  assert.equal(setupBanner({ setup_complete: true, setup: FULL_SETUP }), null);
  const setup = { ...FULL_SETUP, funding_account: false, team_invited: false, complete: false };
  assert.deepEqual(setupTodo(setup), ["Funding account", "Invite your team"]);
  assert.match(setupBanner({ setup_complete: false, setup })?.body ?? "", /Still to do: Funding account, Invite your team\./);
});

test("net pay is integer cents from the run totals", () => {
  assert.equal(netPaySummary(null), null);
  assert.equal(netPaySummary(run("cancelled")), null);
  assert.deepEqual(netPaySummary(run("submitted")), { cents: 1091097, note: "For 6 people." });
  assert.equal(netPaySummary(run("submitted", { employee_count: 1 }))?.note, "For 1 person.");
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

test("not-ready lines are capped", () => {
  const b = (n: string) => ({ employee_id: n, employee_name: n, missing: ["bank_account"] });
  const r = notReadyLines([b("A"), b("B"), b("C"), b("D"), b("E")]);
  assert.equal(r.lines.length, 3);
  assert.equal(r.more, 2);
  assert.equal(r.lines[0], "A is left out. They still need direct deposit.");
  assert.deepEqual(notReadyLines([]), { lines: [], more: 0 });
});

test("activity times are Pacific", () => {
  assert.equal(formatWhen("2026-11-09T17:12:00Z"), "Nov 9, 9:12 AM");
});
