import assert from "node:assert/strict";
import { test } from "node:test";

import {
  actorName,
  actorRoleLabel,
  diffRows,
  entityFilterLabel,
  ENTITY_FILTERS,
  entityTypeParam,
  fieldLabel,
  formatAuditTime,
  formatMonthDayShort,
  formatValue,
  hasDetail,
  isOpenRunState,
  nextTab,
  parseTab,
  runHref,
  runTypeLabel,
  tabHref,
  visibleRows,
  type RunSummary,
} from "./helpers.ts";

const run = (over: Partial<RunSummary>): RunSummary => ({ id: "r1", run_type: "regular", original_run_id: null, pay_date: "2026-10-30", ...over }) as RunSummary;

test("parseTab: valid values win, otherwise the role's home tab", () => {
  assert.equal(parseTab("audit", "admin"), "audit");
  assert.equal(parseTab("runs", "payroll_manager"), "runs");
  assert.equal(parseTab(null, "admin"), "runs");
  assert.equal(parseTab("nonsense", "admin"), "runs");
  assert.equal(parseTab(null, "payroll_manager"), "audit");
  assert.equal(parseTab(undefined, undefined), "runs");
  assert.equal(tabHref("audit"), "/admin/history?tab=audit");
});

test("nextTab: arrows wrap, Home/End jump, other keys are ignored", () => {
  assert.equal(nextTab("runs", "ArrowRight"), "audit");
  assert.equal(nextTab("audit", "ArrowRight"), "runs");
  assert.equal(nextTab("runs", "ArrowLeft"), "audit");
  assert.equal(nextTab("audit", "Home"), "runs");
  assert.equal(nextTab("runs", "End"), "audit");
  assert.equal(nextTab("runs", "Enter"), null);
});

test("runTypeLabel: corrections name the paycheck they fix", () => {
  const original = run({ id: "orig", pay_date: "2026-10-30" });
  const fix = run({ id: "fix", run_type: "correction", original_run_id: "orig", pay_date: "2026-11-13" });
  assert.equal(runTypeLabel(run({}), []), "Regular");
  assert.equal(runTypeLabel(run({ run_type: "bonus" }), []), "Paid outside the schedule");
  assert.equal(runTypeLabel(fix, [original, fix]), "Correction, Oct 30 paycheck");
  assert.equal(runTypeLabel(fix, [fix]), "Correction");
  assert.equal(runTypeLabel(run({ run_type: "final" }), []), "Final paycheck");
});

test("formatMonthDayShort ignores the browser time zone", () => {
  assert.equal(formatMonthDayShort("2026-11-01"), "Nov 1");
  assert.equal(formatMonthDayShort("2026-12-31"), "Dec 31");
});

test("run state pills and links", () => {
  assert.equal(isOpenRunState("draft"), true);
  assert.equal(isOpenRunState("processing"), true);
  assert.equal(isOpenRunState("paid"), false);
  assert.equal(isOpenRunState("cancelled"), false);
  assert.equal(runHref("abc"), "/payroll/runs/abc");
});

test("entity filter maps to the API's entity_type param", () => {
  assert.equal(entityTypeParam(""), undefined);
  assert.equal(entityTypeParam("payroll_run"), "payroll_run");
  assert.equal(entityTypeParam("drop table"), undefined);
  assert.equal(entityFilterLabel("employee"), "Employees");
  assert.equal(entityFilterLabel("zzz"), "Everything");
  assert.equal(new Set(ENTITY_FILTERS.map((f) => f.value)).size, ENTITY_FILTERS.length);
});

test("actors", () => {
  assert.equal(actorName({ actor_name: "Ana Lindqvist" }), "Ana Lindqvist");
  assert.equal(actorName({ actor_name: null }), "Forté (automatic)");
  assert.equal(actorRoleLabel({ actor_role: "payroll_manager" }), "Payroll Manager");
  assert.equal(actorRoleLabel({ actor_role: "admin" }), "Admin");
  assert.equal(actorRoleLabel({ actor_role: null }), null);
  assert.equal(actorRoleLabel({ actor_role: "weird" }), null);
});

test("formatAuditTime is Pacific, across daylight saving", () => {
  // 17:12 UTC in November is 9:12 AM PST; in July 17:12 UTC is 10:12 AM PDT.
  assert.deepEqual(formatAuditTime("2026-11-09T17:12:00Z"), { date: "Nov 9, 2026", time: "9:12 AM PT" });
  assert.deepEqual(formatAuditTime("2026-07-09T17:12:00Z"), { date: "Jul 9, 2026", time: "10:12 AM PT" });
  // Just after midnight UTC is still the previous evening in California.
  assert.deepEqual(formatAuditTime("2026-11-10T03:30:00Z"), { date: "Nov 9, 2026", time: "7:30 PM PT" });
});

test("fieldLabel / formatValue", () => {
  assert.equal(fieldLabel("pay_amount_cents"), "Pay amount");
  assert.equal(fieldLabel("state"), "State");
  assert.equal(formatValue("pay_amount_cents", 2000), "$20.00");
  assert.equal(formatValue("minutes", 480), "480");
  assert.equal(formatValue("held", true), "Yes");
  assert.equal(formatValue("note", null), "None");
  assert.equal(formatValue("note", ""), "None");
  assert.equal(formatValue("state", "draft"), "draft");
  assert.equal(formatValue("ids", [1, 2]), "[1,2]");
});

test("diffRows: changed, added and removed keys", () => {
  const rows = diffRows({ state: "draft", pay_amount_cents: 1800, same: 1 }, { state: "submitted", pay_amount_cents: 2000, same: 1, extra: "x" });
  assert.deepEqual(
    rows.map((r) => [r.key, r.before, r.after, r.changed]),
    [
      ["state", "draft", "submitted", true],
      ["pay_amount_cents", "$18.00", "$20.00", true],
      ["same", "1", "1", false],
      ["extra", null, "x", true],
    ],
  );
  assert.deepEqual(
    visibleRows(rows).map((r) => r.key),
    ["state", "pay_amount_cents", "extra"],
  );
});

test("diffRows with only one side (created / removed), and unchanged-only entries", () => {
  assert.deepEqual(
    diffRows(null, { last4: "4410" }).map((r) => [r.before, r.after, r.changed]),
    [[null, "4410", true]],
  );
  assert.deepEqual(
    diffRows({ last4: "4410" }, null).map((r) => [r.before, r.after]),
    [["4410", null]],
  );
  const same = diffRows({ a: 1 }, { a: 1 });
  assert.deepEqual(visibleRows(same).map((r) => r.key), ["a"]);
});

test("hasDetail", () => {
  assert.equal(hasDetail({ before: null, after: null }), false);
  assert.equal(hasDetail({ before: {}, after: {} }), false);
  assert.equal(hasDetail({ before: null, after: { state: "paid" } }), true);
  // A sign-in records the same status before and after: nothing to show.
  assert.equal(hasDetail({ before: { membership_status: "active" }, after: { membership_status: "active" } }), false);
});
