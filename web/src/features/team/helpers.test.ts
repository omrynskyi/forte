import assert from "node:assert/strict";
import { test } from "node:test";

import {
  activeAdminCount,
  changeRoleError,
  hasErrors,
  inviteError,
  isLastActiveAdmin,
  isLastAdminError,
  memberTitle,
  removeError,
  removeText,
  removeTitle,
  removedMessage,
  roleChangeTitle,
  roleChangedMessage,
  roleLabel,
  rowActions,
  soleAdminHint,
  sortMembers,
  statusLabel,
  teamCountText,
  toInviteBody,
  validateInvite,
  visibleMembers,
  type Member,
} from "./helpers.ts";

const member = (over: Partial<Member> & { id: string }): Member =>
  ({
    email: `${over.id}@larkspur.example`,
    display_name: null,
    role: "payroll_manager",
    status: "active",
    employee_id: null,
    created_at: "2026-11-01T00:00:00Z",
    ...over,
  }) as Member;

const isabel = member({ id: "isabel", role: "admin", display_name: "Isabel Moreno" });
const ana = member({ id: "ana", role: "payroll_manager" });
const rosa = member({ id: "rosa", role: "employee", display_name: "Rosa Delgado", status: "invited" });

const err = (code: string, message?: string) => ({ detail: { code, message } });

test("labels", () => {
  assert.equal(roleLabel("admin"), "Admin");
  assert.equal(roleLabel("payroll_manager"), "Payroll Manager");
  assert.equal(roleLabel("employee"), "Employee");
  assert.equal(statusLabel("active"), "Active");
  assert.equal(statusLabel("invited"), "Invited");
  assert.equal(statusLabel("former"), "Former");
  assert.equal(memberTitle(isabel), "Isabel Moreno");
  assert.equal(memberTitle(ana), "ana@larkspur.example");
  assert.equal(memberTitle(member({ id: "x", display_name: "  " })), "x@larkspur.example");
});

test("visibleMembers hides removed access; sortMembers orders role, then status, then name", () => {
  const removed = member({ id: "gone", status: "removed" });
  const invitedAdmin = member({ id: "zed", role: "admin", status: "invited" });
  const list = [rosa, ana, removed, invitedAdmin, isabel];
  assert.deepEqual(
    sortMembers(visibleMembers(list)).map((m) => m.id),
    ["isabel", "zed", "ana", "rosa"],
  );
  assert.equal(visibleMembers(list).length, 4);
  assert.equal(teamCountText([isabel]), "1 person");
  assert.equal(teamCountText([isabel, ana]), "2 people");
});

test("last active Admin: invited and former Admins don't count", () => {
  const invitedAdmin = member({ id: "inv", role: "admin", status: "invited" });
  assert.equal(activeAdminCount([isabel, ana, invitedAdmin]), 1);
  assert.equal(isLastActiveAdmin(isabel, [isabel, ana, invitedAdmin]), true);
  const second = member({ id: "two", role: "admin" });
  assert.equal(isLastActiveAdmin(isabel, [isabel, second]), false);
  assert.equal(isLastActiveAdmin(ana, [isabel, ana]), false);
});

test("rowActions: Payroll Managers can be promoted or removed", () => {
  assert.deepEqual(rowActions(ana, [isabel, ana], "isabel"), { changeTo: "admin", canRemove: true, note: null });
});

test("rowActions: another Admin can be demoted when two Admins are active", () => {
  const two = member({ id: "two", role: "admin" });
  assert.deepEqual(rowActions(two, [isabel, two], "isabel"), {
    changeTo: "payroll_manager",
    canRemove: true,
    note: null,
  });
});

test("rowActions: your own row offers nothing; the hint depends on the last-Admin guard", () => {
  const two = member({ id: "two", role: "admin" });
  const solo = rowActions(isabel, [isabel, ana], "isabel");
  assert.equal(solo.changeTo, null);
  assert.equal(solo.canRemove, false);
  assert.equal(solo.note, null);
  assert.equal(rowActions(isabel, [isabel, two], "isabel").note, "Another Admin can change your role.");
});

test("rowActions: the last active Admin is guarded even when it isn't you", () => {
  const a = rowActions(isabel, [isabel, ana], "ana");
  assert.equal(a.changeTo, null);
  assert.equal(a.canRemove, false);
  assert.match(a.note ?? "", /only Admin/);
});

test("rowActions: employees and former employees are managed elsewhere", () => {
  assert.deepEqual(rowActions(rosa, [isabel, rosa], "isabel"), {
    changeTo: null,
    canRemove: false,
    note: "Managed on their employee record.",
  });
  const former = member({ id: "f", role: "employee", status: "former" });
  assert.match(rowActions(former, [isabel, former], "isabel").note ?? "", /read-only/);
});

test("soleAdminHint only shows to the sole active Admin", () => {
  assert.match(soleAdminHint([isabel, ana], "isabel") ?? "", /only Admin/);
  const two = member({ id: "two", role: "admin" });
  assert.equal(soleAdminHint([isabel, two], "isabel"), null);
  assert.equal(soleAdminHint([isabel, ana], "ana"), null);
  assert.equal(soleAdminHint([isabel], undefined), null);
});

test("dialog and notice copy", () => {
  assert.equal(roleChangeTitle(ana, "admin"), "Make ana@larkspur.example an Admin?");
  assert.equal(roleChangeTitle(isabel, "payroll_manager"), "Make Isabel Moreno a Payroll Manager?");
  assert.equal(roleChangedMessage(isabel, "payroll_manager"), "Isabel Moreno is now a Payroll Manager.");
  const invited = member({ id: "inv", status: "invited" });
  assert.equal(removeTitle(ana), "Remove ana@larkspur.example?");
  assert.equal(removeTitle(invited), "Cancel inv@larkspur.example's invite?");
  assert.match(removeText(invited), /haven't signed in/);
  assert.match(removeText(ana), /lose access/);
  assert.equal(removedMessage(ana), "ana@larkspur.example was removed from the team.");
  assert.match(removedMessage(invited), /invite for inv@larkspur.example was cancelled/);
});

test("validateInvite and toInviteBody", () => {
  assert.equal(validateInvite({ email: "", role: "admin" }).email, "Enter an email address.");
  assert.equal(validateInvite({ email: "   ", role: "admin" }).email, "Enter an email address.");
  assert.match(validateInvite({ email: "ana@", role: "admin" }).email ?? "", /valid email/);
  assert.match(validateInvite({ email: "ana example.com", role: "admin" }).email ?? "", /valid email/);
  assert.equal(hasErrors(validateInvite({ email: "ana@larkspur.example", role: "admin" })), false);
  assert.equal(hasErrors(validateInvite({ email: "", role: "admin" })), true);
  assert.deepEqual(toInviteBody({ email: "  ana@larkspur.example ", role: "payroll_manager" }), {
    email: "ana@larkspur.example",
    role: "payroll_manager",
  });
});

test("last_admin is explained in plain language for both role change and removal", () => {
  const e = err("last_admin", "Your company must keep at least one active Admin.");
  assert.equal(isLastAdminError(e), true);
  assert.equal(isLastAdminError(err("conflict")), false);
  assert.equal(isLastAdminError(undefined), false);
  assert.match(changeRoleError(e), /at least one active Admin.*role can't change.*Make someone else an Admin/);
  assert.match(removeError(e), /at least one active Admin.*can't be removed.*Make someone else an Admin/);
});

test("changeRoleError", () => {
  assert.match(changeRoleError(err("own_role")), /can't change your own role/);
  assert.match(changeRoleError(err("member_removed")), /already been removed/);
  assert.match(changeRoleError(err("forbidden")), /Only an active Admin/);
  assert.match(changeRoleError(err("not_found")), /Refresh the list/);
  assert.equal(changeRoleError(err("conflict", "Server said so.")), "Server said so.");
  assert.match(changeRoleError(new Error("network")), /Nothing was changed/);
  assert.match(changeRoleError({ detail: [{ msg: "bad" }] }), /Nothing was changed/);
});

test("removeError", () => {
  assert.match(removeError(err("former_member")), /read-only access/);
  assert.match(removeError(err("forbidden")), /Only an active Admin/);
  assert.match(removeError(err("unauthorized")), /Sign in again/);
  assert.equal(removeError(err("conflict", "Nope.")), "Nope.");
  assert.match(removeError(undefined), /Nothing was changed/);
});

test("inviteError", () => {
  assert.match(inviteError(err("email_in_use")), /already belongs to someone on a team/);
  assert.match(inviteError(err("forbidden")), /Only an active Admin/);
  assert.equal(inviteError(err("bad_request", "Use a work email.")), "Use a work email.");
  assert.match(inviteError({ detail: [{ msg: "value is not a valid email address" }] }), /Check the address/);
});
