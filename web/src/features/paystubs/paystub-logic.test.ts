import assert from "node:assert/strict";
import { test } from "node:test";

import {
  correctionHref,
  correctionReasonLabel,
  correctionStatusLabel,
  depositSentence,
  formatPeriod,
  hoursSummary,
  runTypeLabel,
  sortStubs,
  standardRows,
  stubBadges,
  stubSubtitle,
} from "./paystub-logic.ts";

const brief = (status: "opened" | "in_review" | "approved" | "paid" | "cancelled") => ({
  id: "c1",
  status,
  reason: "missed_hours",
  missed_minutes: 90,
  gross_cents: 3675,
  correction_item_id: null,
  created_at: "2026-11-01T00:00:00Z",
});

test("previews sort before final stubs, newest pay date first, stable", () => {
  const sorted = sortStubs([
    { id: "a", is_preview: false, pay_date: "2026-10-16" },
    { id: "b", is_preview: false, pay_date: "2026-10-30" },
    { id: "c", is_preview: true, pay_date: "2026-11-13" },
    { id: "d", is_preview: true, pay_date: "2026-11-27" },
    { id: "e", is_preview: false, pay_date: "2026-10-30" },
  ]);
  assert.deepEqual(
    sorted.map((s) => s.id),
    ["d", "c", "b", "e", "a"],
  );
});

test("sortStubs does not mutate its input", () => {
  const input = [
    { is_preview: false, pay_date: "2026-10-16" },
    { is_preview: true, pay_date: "2026-11-13" },
  ];
  sortStubs(input);
  assert.equal(input[0].is_preview, false);
});

test("badges: preview, correction run, original with corrections", () => {
  assert.deepEqual(stubBadges({ is_preview: true, run_type: "regular", corrects_item_id: null, corrections: [] }), [
    { key: "preview", label: "Preview" },
  ]);
  assert.deepEqual(
    stubBadges({ is_preview: false, run_type: "correction", corrects_item_id: "x", corrections: [] }).map((b) => b.label),
    ["Correction"],
  );
  assert.deepEqual(
    stubBadges({ is_preview: false, run_type: "regular", corrects_item_id: null, corrections: [brief("in_review")] }).map(
      (b) => b.label,
    ),
    ["Correction in progress"],
  );
  assert.deepEqual(
    stubBadges({ is_preview: false, run_type: "regular", corrects_item_id: null, corrections: [brief("paid")] }).map(
      (b) => b.label,
    ),
    ["Corrected"],
  );
  assert.deepEqual(
    stubBadges({ is_preview: false, run_type: "regular", corrects_item_id: null, corrections: [brief("cancelled")] }),
    [],
  );
});

test("labels are plain words", () => {
  assert.equal(runTypeLabel("final"), "Final paycheck");
  assert.equal(stubSubtitle({ is_preview: false, run_type: "regular" }), "Paid");
  assert.equal(stubSubtitle({ is_preview: false, run_type: "bonus" }), "Paid · Bonus");
  assert.equal(stubSubtitle({ is_preview: true, run_type: "regular" }), "Regular pay");
  assert.equal(correctionStatusLabel("in_review"), "Waiting for approval");
  assert.equal(correctionReasonLabel("missed_hours"), "Missed hours");
  assert.equal(correctionReasonLabel(""), "Correction");
});

test("period and deposit sentences", () => {
  assert.equal(formatPeriod("2026-10-26", "2026-11-08"), "Oct 26 to Nov 8");
  assert.equal(formatPeriod("2026-10-26", "2026-11-08", true), "Oct 26 to Nov 8, 2026");
  assert.equal(formatPeriod(null, "2026-11-08"), null);
  assert.equal(
    depositSentence({ deposit_account_last4: "3347", pay_date: "2026-11-13", is_preview: false }),
    "Sent to the account ending 3347 on Friday, Nov 13.",
  );
  assert.equal(
    depositSentence({ deposit_account_last4: "3347", pay_date: "2026-11-13", is_preview: true }),
    "Will be sent to the account ending 3347 on Friday, Nov 13.",
  );
  assert.match(depositSentence({ deposit_account_last4: null, pay_date: "2026-11-13", is_preview: true }), /No bank account/);
});

test("hours summary only for hourly stubs", () => {
  assert.equal(hoursSummary({ pay_type: "hourly", minutes: 4800, rate_cents: 2450 }), "80.0 hours at $24.50 an hour");
  assert.equal(hoursSummary({ pay_type: "salary", minutes: null, rate_cents: 0 }), null);
});

test("standard rows", () => {
  const line = (code: string, amount_cents: number) => ({ code, label: code, explanation: "", amount_cents });
  const rows = standardRows({ earnings: [line("gross", 196000)], taxes: [line("medicare", 2842), line("ca_pit", 0)] });
  assert.deepEqual(
    rows.map((r) => [r.key, r.kind, r.cents]),
    [
      ["gross", "earning", 196000],
      ["medicare", "tax", 2842],
      ["ca_pit", "tax", 0],
    ],
  );
});

test("correction links", () => {
  assert.equal(correctionHref({ correction_item_id: "abc" }), "/me/paystubs/abc");
  assert.equal(correctionHref({ correction_item_id: null }), null);
});
