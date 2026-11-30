import assert from "node:assert/strict";
import test from "node:test";
import { pacificDeadline, periodForPayday, previewSchedule, scheduleRange } from "./dates.ts";
test("biweekly work period crosses year boundaries", () => {
  assert.deepEqual(periodForPayday("2027-01-08"), { start: "2026-12-21", end: "2027-01-03" });
});
test("draft schedule skips weekends and rejects incomplete or invalid dates", () => {
  assert.deepEqual(previewSchedule("2026-12-07", 2), { start: "2026-11-19", end: "2026-12-02", approvalDay: "2026-12-03" });
  for (const value of ["", "2026-02-30", "2026-12-06"]) assert.equal(previewSchedule(value, 2), null);
});
test("deadline uses Pacific date and DST rather than laptop timezone", () => {
  assert.deepEqual(pacificDeadline("2026-11-30T06:54:00Z"), { day: "2026-11-29", label: "Nov 29, 2026", time: "10:54 PM PT" });
  assert.equal(pacificDeadline("2026-07-03T00:00:00Z").time, "5:00 PM PT");
});

test("compact ranges preserve month and cross-year context", () => {
  assert.equal(scheduleRange("2026-11-16", "2026-11-29"), "Nov 16–29");
  assert.equal(scheduleRange("2026-11-30", "2026-12-13"), "Nov 30–Dec 13");
  assert.equal(scheduleRange("2026-12-21", "2027-01-03"), "Dec 21, 2026 – Jan 3, 2027");
});
