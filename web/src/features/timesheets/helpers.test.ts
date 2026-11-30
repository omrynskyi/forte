import assert from "node:assert/strict";
import { test } from "node:test";

import {
  canApprove,
  canReject,
  checkRejectNote,
  daysInRange,
  defaultPeriod,
  isPeriodLocked,
  lockReason,
  longDay,
  MAX_NOTE_LENGTH,
  minutesByDate,
  needsDecision,
  NOTE_REQUIRED_MESSAGE,
  periodOptionLabel,
  periodTitle,
  reviewablePeriods,
  reviewSummary,
  splitWeeks,
  statusLabel,
  sumMinutes,
  todayPacific,
  totalForDays,
  weekLabel,
  weekdayLabel,
  type PayPeriod,
} from "./helpers.ts";

function period(id: string, start: string, end: string, state: string | null = null): PayPeriod {
  return {
    id,
    start_date: start,
    end_date: end,
    pay_date: end,
    cutoff_at: `${end}T00:00:00Z`,
    regular_run_id: state ? `run-${id}` : null,
    regular_run_state: state,
  };
}

const PERIODS = [
  period("p1", "2026-10-12", "2026-10-25", "paid"),
  period("p2", "2026-10-26", "2026-11-08", "draft"),
  period("p3", "2026-11-09", "2026-11-22"),
  period("p4", "2026-11-23", "2026-12-06"),
];

test("defaultPeriod picks the earliest started period that isn't submitted", () => {
  assert.equal(defaultPeriod(PERIODS, "2026-11-10")?.id, "p2");
  // A cancelled run doesn't lock the period.
  const cancelled = [period("a", "2026-10-26", "2026-11-08", "cancelled"), period("b", "2026-11-09", "2026-11-22")];
  assert.equal(defaultPeriod(cancelled, "2026-11-10")?.id, "a");
});

test("defaultPeriod ignores periods that haven't started and falls back to the newest started one", () => {
  assert.equal(defaultPeriod(PERIODS, "2026-10-20")?.id, "p1"); // p1 is paid (locked) and is the only one started
  const allSubmitted = [period("a", "2026-10-12", "2026-10-25", "paid"), period("b", "2026-10-26", "2026-11-08", "submitted")];
  assert.equal(defaultPeriod(allSubmitted, "2026-11-10")?.id, "b");
  assert.equal(defaultPeriod(PERIODS, "2026-09-01"), null);
  assert.equal(defaultPeriod([], "2026-11-10"), null);
});

test("reviewablePeriods: started periods, newest first", () => {
  assert.deepEqual(
    reviewablePeriods(PERIODS, "2026-11-10").map((p) => p.id),
    ["p3", "p2", "p1"],
  );
  assert.deepEqual(reviewablePeriods(PERIODS, "2026-11-23").map((p) => p.id)[0], "p4");
});

test("periodOptionLabel and periodTitle", () => {
  assert.equal(periodOptionLabel(PERIODS[1], "p2"), "Oct 26 to Nov 8, 2026 (current)");
  assert.equal(periodOptionLabel(PERIODS[1], "p3"), "Oct 26 to Nov 8, 2026");
  assert.equal(periodTitle(PERIODS[1]), "Oct 26 to Nov 8");
});

test("isPeriodLocked: only a run past draft locks the period", () => {
  assert.equal(isPeriodLocked({ regular_run_state: null }), false);
  assert.equal(isPeriodLocked({ regular_run_state: "draft" }), false);
  assert.equal(isPeriodLocked({ regular_run_state: "cancelled" }), false);
  for (const s of ["submitted", "approved", "processing", "paid", "failed"]) {
    assert.equal(isPeriodLocked({ regular_run_state: s }), true, s);
  }
  assert.equal(isPeriodLocked(null), false);
});

test("lockReason explains every locked state and is null otherwise", () => {
  assert.equal(lockReason({ regular_run_state: null }), null);
  assert.equal(lockReason({ regular_run_state: "draft" }), null);
  for (const s of ["submitted", "approved", "processing", "paid", "failed"]) {
    assert.match(lockReason({ regular_run_state: s }) ?? "", /locked/, s);
  }
});

test("daysInRange covers a biweekly period and splits into two weeks", () => {
  const days = daysInRange("2026-10-26", "2026-11-08");
  assert.equal(days.length, 14);
  assert.equal(days[0], "2026-10-26");
  assert.equal(days[13], "2026-11-08");
  const weeks = splitWeeks(days);
  assert.equal(weeks.length, 2);
  assert.deepEqual(weeks.map((w) => w.length), [7, 7]);
  assert.equal(weekLabel(weeks[1]), "Week of Nov 2");
  assert.deepEqual(daysInRange("2026-11-08", "2026-10-26"), []);
  assert.deepEqual(daysInRange("2026-01-01", "2026-12-31"), []);
});

test("date labels use the calendar date, not the browser time zone", () => {
  assert.equal(weekdayLabel("2026-10-26"), "Mon");
  assert.equal(longDay("2026-11-08"), "Sunday, Nov 8");
  assert.equal(todayPacific(new Date("2026-11-10T03:00:00Z")), "2026-11-09"); // 7 pm PST on the 9th
});

test("minutes by day, per week and in total", () => {
  const entries = [
    { work_date: "2026-10-26", minutes: 480 },
    { work_date: "2026-10-27", minutes: 450 },
    { work_date: "2026-11-02", minutes: 420 },
  ];
  const by = minutesByDate(entries);
  const [w1, w2] = splitWeeks(daysInRange("2026-10-26", "2026-11-08"));
  assert.equal(totalForDays(by, w1), 930);
  assert.equal(totalForDays(by, w2), 420);
  assert.equal(totalForDays(by, [...w1, ...w2]), 1350);
  assert.equal(sumMinutes([{ total_minutes: 930 }, { total_minutes: 420 }]), 1350);
  assert.equal(sumMinutes([]), 0);
});

test("approve and reject eligibility mirror the API", () => {
  assert.equal(canApprove({ status: "open" }, false), true);
  assert.equal(canApprove({ status: "rejected" }, false), true);
  assert.equal(canApprove({ status: "approved" }, false), false);
  assert.equal(canApprove({ status: "locked" }, false), false);
  assert.equal(canApprove({ status: "open" }, true), false);

  assert.equal(canReject({ status: "open" }, false), true);
  assert.equal(canReject({ status: "approved" }, false), true);
  assert.equal(canReject({ status: "rejected" }, false), false);
  assert.equal(canReject({ status: "locked" }, false), false);
  assert.equal(canReject({ status: "approved" }, true), false);
});

test("needsDecision is true only for open sheets", () => {
  assert.equal(needsDecision({ status: "open" }), true);
  for (const s of ["approved", "rejected", "locked"] as const) assert.equal(needsDecision({ status: s }), false);
});

test("reviewSummary", () => {
  assert.equal(reviewSummary([]), "");
  assert.equal(reviewSummary([{ status: "approved" }, { status: "locked" }]), "Every timesheet is approved.");
  assert.equal(reviewSummary([{ status: "approved" }]), "The timesheet is approved.");
  assert.equal(
    reviewSummary([{ status: "open" }, { status: "approved" }, { status: "approved" }]),
    "1 of 3 timesheets still needs approval.",
  );
  assert.equal(
    reviewSummary([{ status: "open" }, { status: "rejected" }, { status: "approved" }]),
    "2 of 3 timesheets still need approval.",
  );
});

test("checkRejectNote requires a plain-language note", () => {
  assert.deepEqual(checkRejectNote(""), { kind: "invalid", message: NOTE_REQUIRED_MESSAGE });
  assert.deepEqual(checkRejectNote("   \n "), { kind: "invalid", message: NOTE_REQUIRED_MESSAGE });
  assert.deepEqual(checkRejectNote("  Thursday looks 2 hours short.  "), { kind: "ok", note: "Thursday looks 2 hours short." });
  assert.equal(checkRejectNote("x".repeat(MAX_NOTE_LENGTH)).kind, "ok");
  assert.equal(checkRejectNote("x".repeat(MAX_NOTE_LENGTH + 1)).kind, "invalid");
});

test("statusLabel: plain words, and honest once the period is locked", () => {
  assert.equal(statusLabel({ status: "open" }, false), "Needs approval");
  assert.equal(statusLabel({ status: "approved" }, false), "Approved");
  assert.equal(statusLabel({ status: "rejected" }, false), "Sent back");
  assert.equal(statusLabel({ status: "locked" }, false), "Locked");
  assert.equal(statusLabel({ status: "approved" }, true), "Locked");
  assert.equal(statusLabel({ status: "locked" }, true), "Locked");
  assert.equal(statusLabel({ status: "open" }, true), "Not approved");
  assert.equal(statusLabel({ status: "rejected" }, true), "Not approved");
});
