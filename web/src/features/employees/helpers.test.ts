import assert from "node:assert/strict";
import { test } from "node:test";

import {
  filterEmployees,
  formatPay,
  MISSING_LABELS,
  missingLabels,
  statusLabel,
  toCreateBody,
  validateEmployeeForm,
  type EmployeeForm,
} from "./helpers.ts";

test("formatPay", () => {
  assert.equal(formatPay("hourly", 2450), "$24.50 an hour");
  assert.equal(formatPay("hourly", 2000), "$20.00 an hour");
  assert.equal(formatPay("salary", 7800000), "$78,000 a year");
  assert.equal(formatPay("salary", 7800050), "$78,000.50 a year");
  assert.equal(formatPay(null, null), "No pay rate yet");
});

test("missingLabels uses the backend wording", () => {
  assert.deepEqual(missingLabels(["bank_account", "withholding"]), ["Direct deposit", "Tax withholding (W-4 and DE 4)"]);
  assert.equal(MISSING_LABELS.personal_info, "Personal info (SSN, date of birth, address)");
  assert.deepEqual(missingLabels(["new_thing"]), ["new_thing"]);
});

test("filterEmployees", () => {
  const rows = [
    { name: "Marisol Vega", email: "marisol@x.example" },
    { name: "Devon Park", email: "devon@x.example" },
  ];
  assert.equal(filterEmployees(rows, "").length, 2);
  assert.equal(filterEmployees(rows, "   ").length, 2);
  assert.deepEqual(filterEmployees(rows, "VEGA"), [rows[0]]);
  assert.deepEqual(filterEmployees(rows, "park devon"), [rows[1]]);
  assert.equal(filterEmployees(rows, "zzz").length, 0);
});

test("statusLabel", () => {
  assert.equal(statusLabel("active", "invited"), "Invited");
  assert.equal(statusLabel("active", "active"), "Active");
  assert.equal(statusLabel("terminated", "former"), "Former");
});

const good: EmployeeForm = {
  firstName: " Priscilla ",
  lastName: "Ng",
  email: "priscilla@larkspurbakery.example",
  jobTitle: "Counter staff",
  hireDate: "2026-11-16",
  payType: "hourly",
  amount: "19.50",
};

test("validateEmployeeForm", () => {
  assert.deepEqual(validateEmployeeForm(good), {});
  const bad = validateEmployeeForm({ ...good, firstName: "", email: "nope", amount: "0", hireDate: "" });
  assert.deepEqual(Object.keys(bad).sort(), ["amount", "email", "firstName", "hireDate"]);
  assert.equal(validateEmployeeForm({ ...good, amount: "" }).amount, "Enter an hourly rate.");
  assert.equal(validateEmployeeForm({ ...good, payType: "salary", amount: "" }).amount, "Enter a yearly salary.");
  assert.equal(validateEmployeeForm({ ...good, amount: "12.345" }).amount, "Enter an amount like 1,234.50.");
});

test("toCreateBody sends integer cents and uses the start date as effective date", () => {
  assert.deepEqual(toCreateBody(good), {
    first_name: "Priscilla",
    last_name: "Ng",
    email: "priscilla@larkspurbakery.example",
    job_title: "Counter staff",
    hire_date: "2026-11-16",
    compensation: { pay_type: "hourly", amount_cents: 1950, effective_date: "2026-11-16" },
  });
});
