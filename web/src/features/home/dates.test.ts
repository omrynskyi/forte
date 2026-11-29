import assert from "node:assert/strict";
import { test } from "node:test";

import { formatLongDay, formatPayDay, formatShortDay, parseIsoDate } from "./dates.ts";

test("API dates are read as local calendar days", () => {
  assert.equal(formatPayDay("2026-11-13"), "Friday, Nov 13");
  assert.equal(formatShortDay("2026-10-30"), "Oct 30");
  assert.equal(formatLongDay(new Date(2026, 10, 10)), "Tuesday, Nov 10");
});

test("bad dates don't throw", () => {
  assert.equal(parseIsoDate("nope"), null);
  assert.equal(formatPayDay("nope"), "nope");
});
