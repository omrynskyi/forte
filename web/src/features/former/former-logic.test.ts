import assert from "node:assert/strict";
import { test } from "node:test";

import {
  contactSentence,
  endedSentence,
  formatEndedDate,
  formerBadges,
  formerSubtitle,
  isFinalPaycheck,
  orderFormerStubs,
  spansYears,
  stubDayLabel,
} from "./former-logic.ts";

test("ended date reads like the design: Sep 25, 2026", () => {
  assert.equal(formatEndedDate("2026-09-25"), "Sep 25, 2026");
  assert.equal(formatEndedDate("2027-01-02"), "Jan 2, 2027");
});

test("a missing or malformed ended date is null, never 'Invalid Date'", () => {
  assert.equal(formatEndedDate(null), null);
  assert.equal(formatEndedDate(undefined), null);
  assert.equal(formatEndedDate(""), null);
  assert.equal(formatEndedDate("not-a-date"), null);
  assert.equal(formatEndedDate("2026-13-45"), null);
});

test("ended sentence names the company and date, with sensible fallbacks", () => {
  assert.equal(endedSentence("Larkspur Bakery", "2026-09-25"), "Your time at Larkspur Bakery ended Sep 25, 2026.");
  assert.equal(endedSentence("Larkspur Bakery", null), "Your time at Larkspur Bakery has ended.");
  assert.equal(endedSentence(undefined, "2026-09-25"), "Your time at your employer ended Sep 25, 2026.");
  assert.equal(endedSentence("  ", null), "Your time at your employer has ended.");
});

test("stubs sort newest first and the final paycheck leads on a shared day, stable otherwise", () => {
  const sorted = orderFormerStubs([
    { id: "a", pay_date: "2026-09-11", run_type: "regular" as const },
    { id: "b", pay_date: "2026-09-25", run_type: "regular" as const },
    { id: "c", pay_date: "2026-09-25", run_type: "final" as const },
    { id: "d", pay_date: "2026-08-28", run_type: "regular" as const },
    { id: "e", pay_date: "2026-09-25", run_type: "regular" as const },
  ]);
  assert.deepEqual(
    sorted.map((s) => s.id),
    ["c", "b", "e", "a", "d"],
  );
});

test("ordering does not mutate its input", () => {
  const input = [
    { pay_date: "2026-08-28", run_type: "regular" as const },
    { pay_date: "2026-09-25", run_type: "final" as const },
  ];
  orderFormerStubs(input);
  assert.equal(input[0].pay_date, "2026-08-28");
});

test("only final runs are labeled Final paycheck", () => {
  assert.equal(isFinalPaycheck({ run_type: "final" }), true);
  assert.equal(isFinalPaycheck({ run_type: "regular" }), false);
  assert.deepEqual(formerBadges({ is_preview: false, run_type: "final", corrects_item_id: null }), [
    { key: "final", label: "Final paycheck" },
  ]);
  assert.deepEqual(formerBadges({ is_preview: false, run_type: "regular", corrects_item_id: null }), []);
  assert.deepEqual(
    formerBadges({ is_preview: true, run_type: "final", corrects_item_id: null }).map((b) => b.label),
    ["Final paycheck", "Preview"],
  );
  assert.deepEqual(
    formerBadges({ is_preview: false, run_type: "correction", corrects_item_id: "x" }).map((b) => b.label),
    ["Correction"],
  );
});

test("subtitle for unlabeled rows", () => {
  assert.equal(formerSubtitle({ is_preview: false, run_type: "regular" }), "Paid");
  assert.equal(formerSubtitle({ is_preview: false, run_type: "bonus" }), "Paid · Bonus");
  assert.equal(formerSubtitle({ is_preview: true, run_type: "regular" }), "Regular pay");
});

test("the year shows only when the stubs span more than one year", () => {
  assert.equal(spansYears([{ pay_date: "2026-09-25" }, { pay_date: "2026-01-02" }]), false);
  assert.equal(spansYears([{ pay_date: "2026-12-25" }, { pay_date: "2025-12-26" }]), true);
  assert.equal(spansYears([]), false);
  assert.equal(stubDayLabel("2026-09-25", false), "Sep 25");
  assert.equal(stubDayLabel("2026-09-25", true), "Sep 25, 2026");
});

test("contact sentence never doubles the period after 'Inc.'", () => {
  assert.equal(contactSentence("Larkspur Bakery, Inc."), "To change something, contact Larkspur Bakery, Inc.");
  assert.equal(contactSentence("Larkspur Bakery"), "To change something, contact Larkspur Bakery.");
  assert.equal(contactSentence(null), "To change something, contact your employer.");
});
