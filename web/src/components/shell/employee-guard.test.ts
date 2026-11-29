import assert from "node:assert/strict";
import { test } from "node:test";

import { employeeRedirect, formerMayVisit, inOnboarding } from "./employee-guard.ts";

const employee = {
  employee_id: "e1",
  membership: { role: "employee", status: "active" },
  company: { id: "c1" },
  onboarding: { complete: true },
};

test("signed-in employee may see /me pages", () => {
  assert.equal(employeeRedirect(employee, "/me", "/me"), null);
  assert.equal(employeeRedirect(employee, "/me/paystubs/abc", "/me"), null);
});

test("staff without an employee record go to their own home", () => {
  const admin = { ...employee, employee_id: null, membership: { role: "admin", status: "active" } };
  assert.equal(employeeRedirect(admin, "/me", "/admin"), "/admin");
});

test("no company goes to setup", () => {
  assert.equal(employeeRedirect({ ...employee, company: null }, "/me", "/setup"), "/setup");
});

test("former employees only reach /me/former and paystubs", () => {
  const former = { ...employee, membership: { role: "employee", status: "former" } };
  assert.equal(employeeRedirect(former, "/me", "/me/former"), "/me/former");
  assert.equal(employeeRedirect(former, "/me/hours", "/me/former"), "/me/former");
  assert.equal(employeeRedirect(former, "/me/account", "/me/former"), "/me/former");
  assert.equal(employeeRedirect(former, "/me/former", "/me/former"), null);
  assert.equal(employeeRedirect(former, "/me/paystubs", "/me/former"), null);
  assert.equal(employeeRedirect(former, "/me/paystubs/abc", "/me/former"), null);
});

test("incomplete onboarding is sent to the wizard, but can stay inside it", () => {
  const fresh = { ...employee, onboarding: { complete: false } };
  assert.equal(employeeRedirect(fresh, "/me", "/me"), "/me/onboarding/address");
  assert.equal(employeeRedirect(fresh, "/me/paystubs", "/me"), "/me/onboarding/address");
  assert.equal(employeeRedirect(fresh, "/me/onboarding/taxes", "/me"), null);
});

test("staff on payroll are never forced into onboarding", () => {
  const ana = {
    ...employee,
    membership: { role: "payroll_manager", status: "active" },
    onboarding: { complete: false },
  };
  assert.equal(employeeRedirect(ana, "/me", "/payroll"), null);
});

test("an active employee is moved off /me/former", () => {
  assert.equal(employeeRedirect(employee, "/me/former", "/me"), "/me");
});

test("path helpers", () => {
  assert.equal(inOnboarding("/me/onboarding/deposit"), true);
  assert.equal(inOnboarding("/me/onboardingx"), false);
  assert.equal(formerMayVisit("/me/paystubsx"), false);
});
