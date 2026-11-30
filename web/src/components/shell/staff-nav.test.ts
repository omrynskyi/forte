import assert from "node:assert/strict";
import { test } from "node:test";

import { activeHref, ADMIN_NAV, MANAGER_NAV, navFor, staffGuard } from "./staff-nav.ts";

type MeArg = Parameters<typeof staffGuard>[0];

function me(role: "admin" | "payroll_manager" | "employee", status = "active", company = true): MeArg {
  return {
    company: company ? { id: "c", legal_name: "Larkspur Bakery", setup_complete: true } : null,
    membership: { id: "m", role, status },
    display_name: "Test",
    email: "t@example.com",
    employee_id: null,
    onboarding: null,
    user_id: "u",
  } as MeArg;
}

test("nav lists per role", () => {
  assert.deepEqual(
    ADMIN_NAV.map((i) => i.href),
    ["/admin", "/payroll", "/timesheets", "/employees", "/corrections", "/admin/team", "/admin/history", "/admin/setup"],
  );
  assert.deepEqual(
    MANAGER_NAV.map((i) => i.href),
    ["/payroll", "/timesheets", "/employees", "/corrections", "/admin/history"],
  );
  assert.equal(navFor("admin"), ADMIN_NAV);
  assert.equal(navFor("payroll_manager"), MANAGER_NAV);
});

test("activeHref: longest match wins, nested routes keep their section lit", () => {
  assert.equal(activeHref(ADMIN_NAV, "/admin"), "/admin");
  assert.equal(activeHref(ADMIN_NAV, "/admin/team"), "/admin/team");
  assert.equal(activeHref(ADMIN_NAV, "/payroll/runs/abc"), "/payroll");
  assert.equal(activeHref(ADMIN_NAV, "/employees/abc"), "/employees");
  assert.equal(activeHref(MANAGER_NAV, "/corrections/new"), "/corrections");
  assert.equal(activeHref(MANAGER_NAV, "/payrollish"), null);
  assert.equal(activeHref(MANAGER_NAV, "/admin/history"), "/admin/history");
  assert.equal(activeHref(ADMIN_NAV, "/corrections/new"), "/corrections");
  assert.equal(activeHref(ADMIN_NAV, "/admin/history"), "/admin/history");
});

test("staffGuard", () => {
  assert.deepEqual(staffGuard(me("admin"), "/admin/team", "/admin"), { kind: "ok", role: "admin" });
  assert.deepEqual(staffGuard(me("payroll_manager"), "/payroll", "/payroll"), { kind: "ok", role: "payroll_manager" });
  assert.deepEqual(staffGuard(me("payroll_manager"), "/admin", "/payroll"), { kind: "redirect", to: "/payroll" });
  assert.deepEqual(staffGuard(me("payroll_manager"), "/admin/setup", "/payroll"), { kind: "redirect", to: "/payroll" });
  // C-11: the audit log is the one /admin page a Payroll Manager may open.
  assert.deepEqual(staffGuard(me("payroll_manager"), "/admin/history", "/payroll"), { kind: "ok", role: "payroll_manager" });
  assert.deepEqual(staffGuard(me("payroll_manager"), "/admin/history/x", "/payroll"), { kind: "ok", role: "payroll_manager" });
  assert.deepEqual(staffGuard(me("payroll_manager"), "/admin/historyx", "/payroll"), { kind: "redirect", to: "/payroll" });
  assert.deepEqual(staffGuard(me("employee"), "/admin/history", "/me"), { kind: "redirect", to: "/me" });
  assert.deepEqual(staffGuard(me("employee"), "/payroll", "/me"), { kind: "redirect", to: "/me" });
  assert.deepEqual(staffGuard(me("admin", "former"), "/admin", "/me/former"), { kind: "redirect", to: "/me/former" });
  assert.deepEqual(staffGuard(me("admin", "active", false), "/admin", "/setup"), { kind: "redirect", to: "/setup" });
});
