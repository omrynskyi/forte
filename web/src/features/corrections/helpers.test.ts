import assert from "node:assert/strict";
import { test } from "node:test";

import {
  canCorrectItem,
  checkMissedHours,
  correctionBasis,
  correctionBody,
  correctionErrorMessage,
  correctionNewHref,
  correctionRunLinkLabel,
  firstName,
  formatRate,
  isOpenCorrection,
  MAX_MISSED_MINUTES,
  paidForSentence,
  previewLines,
} from "./helpers.ts";

test("canCorrectItem: hourly only, never your own pay", () => {
  assert.equal(canCorrectItem({ pay_type: "hourly", is_caller: false }), true);
  assert.equal(canCorrectItem({ pay_type: "salary", is_caller: false }), false);
  assert.equal(canCorrectItem({ pay_type: "hourly", is_caller: true }), false);
});

test("correctionNewHref", () => {
  assert.equal(correctionNewHref("abc-123"), "/corrections/new?item=abc-123");
});

test("checkMissedHours", () => {
  assert.deepEqual(checkMissedHours(""), { kind: "empty" });
  assert.deepEqual(checkMissedHours("   "), { kind: "empty" });
  assert.deepEqual(checkMissedHours("6.5"), { kind: "ok", minutes: 390 });
  assert.deepEqual(checkMissedHours("6:30"), { kind: "ok", minutes: 390 });
  assert.equal(checkMissedHours("abc").kind, "invalid");
  assert.equal(checkMissedHours("-2").kind, "invalid");
  assert.deepEqual(checkMissedHours("0"), { kind: "invalid", message: "Hours owed must be more than zero." });
  assert.equal(checkMissedHours("0:00").kind, "invalid");
  assert.equal(MAX_MISSED_MINUTES, 20160);
});

test("correctionBody fixes the reason to missed hours", () => {
  assert.deepEqual(correctionBody("item-1", 390), {
    original_item_id: "item-1",
    reason: "missed_hours",
    missed_minutes: 390,
  });
});

test("previewLines are integer cents straight from the API", () => {
  assert.deepEqual(previewLines({ gross_cents: 14300, employee_taxes_cents: 2621, net_cents: 11679 }), {
    gross: 14300,
    withheld: 2621,
    takeHome: 11679,
  });
});

test("formatting", () => {
  assert.equal(formatRate(2200), "$22.00 an hour");
  assert.equal(paidForSentence(4080, 390), "68.0 hours, short by 6.5");
  assert.equal(paidForSentence(4080, null), "68.0 hours");
  assert.equal(paidForSentence(null, 390), "Hours not recorded");
  assert.equal(correctionBasis({ missed_minutes: 390, rate_cents: 2200 }), "6.5 hours at $22.00 an hour");
  assert.equal(firstName("Tomas Weber"), "Tomas");
});

test("isOpenCorrection", () => {
  assert.equal(isOpenCorrection({ status: "opened" }), true);
  assert.equal(isOpenCorrection({ status: "in_review" }), true);
  assert.equal(isOpenCorrection({ status: "approved" }), false);
  assert.equal(isOpenCorrection({ status: "paid" }), false);
});

test("correctionErrorMessage is plain language", () => {
  const e = (code: string, message = "api words") => ({ detail: { code, message } });
  assert.match(correctionErrorMessage(e("original_not_paid")), /has been paid/);
  assert.match(correctionErrorMessage(e("original_not_hourly")), /hourly paycheck/);
  assert.match(correctionErrorMessage(e("own_compensation")), /Someone else/);
  assert.match(correctionErrorMessage(e("employee_not_ready")), /bank account/);
  assert.match(correctionErrorMessage(e("tax_unavailable")), /tax calculator/);
  assert.match(correctionErrorMessage(e("not_found")), /couldn't find that paycheck/);
  // Unknown codes fall back to the API's own sentence, then to a generic one.
  assert.equal(correctionErrorMessage(e("something_else", "Plain API sentence.")), "Plain API sentence.");
  assert.equal(correctionErrorMessage(undefined), "Something went wrong. Try again.");
  assert.equal(correctionErrorMessage({ detail: [{ msg: "x" }] }), "Some fields need another look.");
  assert.match(correctionErrorMessage({ detail: { code: "not_implemented", task: "A-07" } }), /A-07/);
});

test("correctionRunLinkLabel", () => {
  assert.equal(correctionRunLinkLabel({ status: "opened" }), "Open and submit");
  assert.equal(correctionRunLinkLabel({ status: "in_review" }), "Open run");
  assert.equal(correctionRunLinkLabel({ status: "paid" }), "Open run");
});
