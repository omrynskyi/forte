import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildDrafts,
  draftErrors,
  formatDayLabel,
  formatPeriodRange,
  hasChanges,
  minutesToDraft,
  parseDayHours,
  periodDays,
  planSave,
  statusNotice,
  todayPacific,
  totalMinutes,
} from "./hours-logic.ts";

test("decimal hours: 7.5, 8, .5 and 7. all read as minutes", () => {
  assert.deepEqual(parseDayHours("7.5"), { kind: "ok", minutes: 450 });
  assert.deepEqual(parseDayHours("8"), { kind: "ok", minutes: 480 });
  assert.deepEqual(parseDayHours("7.25"), { kind: "ok", minutes: 435 });
  assert.deepEqual(parseDayHours(".5"), { kind: "ok", minutes: 30 });
  assert.deepEqual(parseDayHours("7."), { kind: "ok", minutes: 420 });
  assert.deepEqual(parseDayHours("  6.5  "), { kind: "ok", minutes: 390 });
});

test("h:mm hours: 7:30 and 0:45", () => {
  assert.deepEqual(parseDayHours("7:30"), { kind: "ok", minutes: 450 });
  assert.deepEqual(parseDayHours("0:45"), { kind: "ok", minutes: 45 });
  assert.deepEqual(parseDayHours("12:00"), { kind: "ok", minutes: 720 });
});

test("blank means no hours, not an error", () => {
  assert.deepEqual(parseDayHours(""), { kind: "empty" });
  assert.deepEqual(parseDayHours("   "), { kind: "empty" });
});

test("a day can't hold more than 24 hours", () => {
  assert.deepEqual(parseDayHours("24"), { kind: "ok", minutes: 1440 });
  assert.deepEqual(parseDayHours("24:00"), { kind: "ok", minutes: 1440 });
  assert.equal(parseDayHours("24:01").kind, "invalid");
  assert.equal(parseDayHours("25").kind, "invalid");
  assert.equal(parseDayHours("99:00").kind, "invalid");
});

test("garbage is invalid with a plain-language message", () => {
  for (const bad of ["abc", "7:6", "7:60", "-1", "7,5", "1e3", "7h", "7.555", "7:30:00", "--"]) {
    const p = parseDayHours(bad);
    assert.equal(p.kind, "invalid", bad);
    if (p.kind === "invalid") assert.match(p.message, /7\.5 or 7:30/);
  }
});

test("minutes round-trip through the text box without drifting", () => {
  assert.equal(minutesToDraft(450), "7.5");
  assert.equal(minutesToDraft(0), "");
  for (let m = 1; m <= 1440; m += 1) {
    assert.deepEqual(parseDayHours(minutesToDraft(m)), { kind: "ok", minutes: m }, `${m} minutes`);
  }
});

test("period days run from the start up to today, never into the future", () => {
  const all = periodDays("2026-11-09", "2026-11-22", "2026-12-31");
  assert.equal(all.length, 14);
  assert.equal(all[0], "2026-11-09");
  assert.equal(all[13], "2026-11-22");

  assert.deepEqual(periodDays("2026-11-09", "2026-11-22", "2026-11-11"), ["2026-11-09", "2026-11-10", "2026-11-11"]);
  assert.deepEqual(periodDays("2026-11-09", "2026-11-22", "2026-11-09"), ["2026-11-09"]);
  assert.deepEqual(periodDays("2026-11-09", "2026-11-22", "2026-11-08"), []);
});

test("period days cross month and year ends", () => {
  assert.deepEqual(periodDays("2026-12-29", "2027-01-11", "2027-01-02"), [
    "2026-12-29",
    "2026-12-30",
    "2026-12-31",
    "2027-01-01",
    "2027-01-02",
  ]);
  assert.deepEqual(periodDays("nope", "2026-11-22", "2026-11-11"), []);
});

test("today is the Pacific calendar day, whatever the device time zone", () => {
  assert.equal(todayPacific(new Date("2026-11-30T07:30:00Z")), "2026-11-29"); // 11:30 PM Sunday in LA
  assert.equal(todayPacific(new Date("2026-11-30T08:30:00Z")), "2026-11-30");
  assert.equal(todayPacific(new Date("2026-07-01T06:59:00Z")), "2026-06-30"); // daylight time
});

test("labels read like the design", () => {
  assert.equal(formatDayLabel("2026-11-09"), "Mon, Nov 9");
  assert.equal(formatDayLabel("nope"), "nope");
  assert.equal(formatPeriodRange("2026-11-09", "2026-11-22"), "Nov 9 to Nov 22");
});

const days = ["2026-11-09", "2026-11-10", "2026-11-11"];
const saved = [
  { work_date: "2026-11-09", minutes: 570 },
  { work_date: "2026-11-10", minutes: 120 },
];

test("drafts start from what is saved; days with nothing are empty", () => {
  assert.deepEqual(buildDrafts(days, saved), { "2026-11-09": "9.5", "2026-11-10": "2.0", "2026-11-11": "" });
});

test("the live total follows the boxes", () => {
  const drafts = buildDrafts(days, saved);
  assert.equal(totalMinutes(days, drafts, saved), 690);
  assert.equal(totalMinutes(days, { ...drafts, "2026-11-11": "7:30" }, saved), 1140);
  assert.equal(totalMinutes(days, { ...drafts, "2026-11-09": "" }, saved), 120);
});

test("a half-typed box keeps its saved value in the total", () => {
  const drafts = { ...buildDrafts(days, saved), "2026-11-09": "7:" };
  assert.equal(totalMinutes(days, drafts, saved), 690);
  assert.deepEqual(Object.keys(draftErrors(days, drafts)), ["2026-11-09"]);
});

test("nothing changed means nothing to save", () => {
  const drafts = buildDrafts(days, saved);
  assert.equal(hasChanges(days, drafts, saved), false);
  assert.deepEqual(planSave(days, drafts, saved), { kind: "nothing" });
  // "9.50" and "9:30" are the same as the saved 9.5
  assert.deepEqual(planSave(days, { ...drafts, "2026-11-09": "9:30" }, saved), { kind: "nothing" });
});

test("only the changed days are sent; clearing a box sends 0 to delete it", () => {
  const drafts = { ...buildDrafts(days, saved), "2026-11-10": "", "2026-11-11": "7.5" };
  assert.equal(hasChanges(days, drafts, saved), true);
  assert.deepEqual(planSave(days, drafts, saved), {
    kind: "save",
    entries: [
      { work_date: "2026-11-10", minutes: 0 },
      { work_date: "2026-11-11", minutes: 450 },
    ],
  });
});

test("a blank box for a day that never had hours isn't sent", () => {
  const drafts = buildDrafts(days, saved);
  assert.deepEqual(planSave(days, { ...drafts, "2026-11-11": "  " }, saved), { kind: "nothing" });
});

test("invalid boxes block the save and name the day", () => {
  const drafts = { ...buildDrafts(days, saved), "2026-11-11": "lots" };
  const plan = planSave(days, drafts, saved);
  assert.equal(plan.kind, "invalid");
  if (plan.kind === "invalid") assert.deepEqual(Object.keys(plan.errors), ["2026-11-11"]);
});

test("resubmitting a rejected sheet sends every day with hours, even unchanged ones", () => {
  const drafts = buildDrafts(days, saved);
  assert.deepEqual(planSave(days, drafts, saved, true), {
    kind: "save",
    entries: [
      { work_date: "2026-11-09", minutes: 570 },
      { work_date: "2026-11-10", minutes: 120 },
    ],
  });
  assert.deepEqual(planSave(days, buildDrafts(days, []), [], true), { kind: "nothing" });
});

test("approved: says who approved and that it can't change", () => {
  const n = statusNotice("approved", false, null, "Priya Shah");
  assert.equal(n?.title, "Approved by Priya Shah");
  assert.match(n?.body ?? "", /can't be changed/);
  assert.equal(statusNotice("approved", false, null, null)?.title, "Approved");
  assert.equal(n?.note, undefined);
});

test("rejected: carries the manager's note so the employee can fix it", () => {
  const n = statusNotice("rejected", true, "  Tuesday looks too short.  ", "Priya Shah");
  assert.equal(n?.tone, "warning");
  assert.equal(n?.note, "Tuesday looks too short.");
  assert.match(n?.body ?? "", /save to send them again/);
  // no reviewer name -> still reads fine
  assert.match(statusNotice("rejected", true, "x", null)?.body ?? "", /^Your manager asked/);
});

test("locked: explains why it is read only", () => {
  const n = statusNotice("locked", false, null, null);
  assert.equal(n?.title, "Locked");
  assert.match(n?.body ?? "", /Payroll was submitted/);
});

test("a plain editable open sheet has no banner; a non-editable open one explains itself", () => {
  assert.equal(statusNotice("open", true, null, null), null);
  assert.equal(statusNotice("open", false, null, null)?.title, "Read only");
});
