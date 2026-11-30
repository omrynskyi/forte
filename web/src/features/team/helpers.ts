/**
 * Pure logic for Team and roles (C-04, design: Admin-Team): labels, the invite form, which actions a
 * row offers, and plain-language text for the API's error codes. No React, no alias imports, so
 * `node --test` loads it directly.
 *
 * Rules mirrored from B-04 (api/app/routers/members.py). The server is the authority; these only
 * decide what to offer, and every server error still reaches the user through the *Error functions:
 * - D17: Admins invite Admins and Payroll Managers. Employees are added from the Employees page.
 * - Admin <-> Payroll Manager is the only role change offered here. Employees are managed on their
 *   record, and "People on payroll can't be removed here" (End employment does that).
 * - CO-5: a company always keeps one active Admin (409 `last_admin`). Nobody changes their own role.
 */
import type { Schemas } from "../../lib/api/client.ts";

export type Member = Schemas["MemberOut"];
export type Role = Member["role"];
export type MemberStatus = Member["status"];

export type StaffRoleValue = "admin" | "payroll_manager";

// --- Labels ------------------------------------------------------------------------------------

export function roleLabel(role: Role): string {
  switch (role) {
    case "admin":
      return "Admin";
    case "payroll_manager":
      return "Payroll Manager";
    default:
      return "Employee";
  }
}

export function statusLabel(status: MemberStatus): string {
  switch (status) {
    case "active":
      return "Active";
    case "invited":
      return "Invited";
    case "former":
      return "Former";
    default:
      return "Removed";
  }
}

/** Admin and Payroll Manager invites have no employee record, so there is no name to show. */
export function memberName(member: Pick<Member, "display_name">): string | null {
  const name = member.display_name?.trim();
  return name ? name : null;
}

/** What to call someone in a sentence: their name, else their email. */
export function memberTitle(member: Pick<Member, "display_name" | "email"> & { status?: Member["status"] }): string {
  // Until they accept, a person is known by the email they were invited at.
  if (member.status === "invited") return member.email;
  return memberName(member) ?? member.email;
}

export const ROLE_DESCRIPTIONS: ReadonlyArray<{ role: Role; title: string; text: string }> = [
  {
    role: "admin",
    title: "Admin",
    text: "Signs up the company, connects the bank and approves payroll. The only role that can.",
  },
  { role: "payroll_manager", title: "Payroll Manager", text: "Prepares payroll. Can't approve it or edit their own pay." },
  {
    role: "employee",
    title: "Employee",
    text: "Logs hours if they're hourly, manages their own details and reads their paystubs.",
  },
];

// --- The list ----------------------------------------------------------------------------------

const ROLE_ORDER: Record<Role, number> = { admin: 0, payroll_manager: 1, employee: 2 };
const STATUS_ORDER: Record<MemberStatus, number> = { active: 0, invited: 1, former: 2, removed: 3 };

/** People who still have a place on the team. Removed members have no access and are not listed. */
export function visibleMembers(members: readonly Member[]): Member[] {
  return members.filter((m) => m.status !== "removed");
}

/** Admins first, then Payroll Managers, then employees; active before invited; then by name. */
export function sortMembers(members: readonly Member[]): Member[] {
  return [...members].sort(
    (a, b) =>
      ROLE_ORDER[a.role] - ROLE_ORDER[b.role] ||
      STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
      memberTitle(a).localeCompare(memberTitle(b)),
  );
}

export function activeAdminCount(members: readonly Member[]): number {
  return members.filter((m) => m.role === "admin" && m.status === "active").length;
}

export function isLastActiveAdmin(member: Member, members: readonly Member[]): boolean {
  return member.role === "admin" && member.status === "active" && activeAdminCount(members) <= 1;
}

export function teamCountText(members: readonly Member[]): string {
  const n = members.length;
  return `${n} ${n === 1 ? "person" : "people"}`;
}

// --- Row actions -------------------------------------------------------------------------------

export type RowActions = {
  /** The role this row would change to, when a change is offered. */
  changeTo: StaffRoleValue | null;
  canRemove: boolean;
  /** Plain-language reason when nothing (or less) is offered. Shown in the row. */
  note: string | null;
};

/**
 * What a row offers. Admin and Payroll Manager rows get "make X" and "Remove". Your own row gets
 * nothing (the server refuses both for good reasons). The last active Admin is protected before the
 * click, with the reason in the row. Employees and former employees are managed on their record.
 */
export function rowActions(member: Member, members: readonly Member[], selfMembershipId: string | undefined): RowActions {
  if (member.id === selfMembershipId) {
    return {
      changeTo: null,
      canRemove: false,
      note: isLastActiveAdmin(member, members) ? null : "Another Admin can change your role.",
    };
  }
  // Employees and former employees are managed elsewhere; one footnote under the table says so (TR4).
  if (member.role === "employee" || member.status === "former") {
    return { changeTo: null, canRemove: false, note: null };
  }
  if (isLastActiveAdmin(member, members)) {
    return { changeTo: null, canRemove: false, note: "The only Admin. Make someone else an Admin first." };
  }
  return { changeTo: member.role === "admin" ? "payroll_manager" : "admin", canRemove: true, note: null };
}

/** Shown under the table when the signed-in Admin is the only active Admin. */
export function soleAdminHint(members: readonly Member[], selfMembershipId: string | undefined): string | null {
  const self = members.find((m) => m.id === selfMembershipId);
  if (!self || !isLastActiveAdmin(self, members)) return null;
  return "Invite a second Admin so the company is never left without one. Until then, nobody can change your role or remove you.";
}

// --- Dialog copy -------------------------------------------------------------------------------

export function roleChangeTitle(member: Member, to: StaffRoleValue): string {
  return `Make ${memberTitle(member)} ${to === "admin" ? "an Admin" : "a Payroll Manager"}?`;
}

export function roleChangeText(to: StaffRoleValue): string {
  return to === "admin"
    ? "Admins can approve payroll, connect the bank and manage the team. This gives them the same access you have."
    : "Payroll Managers prepare payroll but can't approve it, change the bank account or manage the team. They lose all of that Admin access.";
}

export function removeTitle(member: Member): string {
  return member.status === "invited" ? `Cancel ${memberTitle(member)}'s invite?` : `Remove ${memberTitle(member)}?`;
}

export function removeText(member: Member): string {
  return member.status === "invited"
    ? "They haven't signed in yet. The invite link stops working and they won't have access."
    : "They lose access to Forté right away. This is written to the audit log.";
}

export function roleChangedMessage(member: Member, to: StaffRoleValue): string {
  return `${memberTitle(member)} is now ${to === "admin" ? "an Admin" : "a Payroll Manager"}.`;
}

export function removedMessage(member: Member): string {
  return member.status === "invited"
    ? `The invite for ${memberTitle(member)} was cancelled.`
    : `${memberTitle(member)} was removed from the team.`;
}

// --- Invite form -------------------------------------------------------------------------------

export type InviteForm = { email: string; role: StaffRoleValue };
export type InviteErrors = Partial<Record<"email", string>>;

export const INVITE_ROLES: ReadonlyArray<{ value: StaffRoleValue; label: string; hint: string }> = [
  { value: "payroll_manager", label: "Payroll Manager", hint: "Prepares payroll. You approve it." },
  { value: "admin", label: "Admin", hint: "Can approve payroll and manage the team." },
];

export function validateInvite(form: InviteForm): InviteErrors {
  const v = form.email.trim();
  if (!v) return { email: "Enter an email address." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return { email: "Enter a valid email address, like ana@example.com." };
  return {};
}

export function hasErrors(errors: InviteErrors): boolean {
  return Object.values(errors).some(Boolean);
}

export function toInviteBody(form: InviteForm): Schemas["InviteIn"] {
  return { email: form.email.trim(), role: form.role };
}

// --- Server errors, in plain language ----------------------------------------------------------

type ErrorDetail = { code?: string; message?: string };

function detailOf(error: unknown): ErrorDetail {
  const detail = (error as { detail?: unknown } | null | undefined)?.detail;
  return typeof detail === "object" && detail !== null && !Array.isArray(detail) ? (detail as ErrorDetail) : {};
}

/** True for the 409 that protects the company's last active Admin. */
export function isLastAdminError(error: unknown): boolean {
  return detailOf(error).code === "last_admin";
}

const LAST_ADMIN_CHANGE =
  "Your company must keep at least one active Admin, so this role can't change. Make someone else an Admin first, then try again.";
const LAST_ADMIN_REMOVE =
  "Your company must keep at least one active Admin, so this person can't be removed. Make someone else an Admin first, then try again.";

function shared(d: ErrorDetail): string | null {
  switch (d.code) {
    case "forbidden":
      return "Only an active Admin can change team access.";
    case "not_found":
      return "We couldn't find this person. They may already have been removed. Refresh the list and try again.";
    case "unauthorized":
      return "Your session ended. Sign in again, then try once more.";
    default:
      return null;
  }
}

/** Invite someone. */
export function inviteError(error: unknown): string {
  const d = detailOf(error);
  if (d.code === "email_in_use") {
    return "This email already belongs to someone on a team, so it can't be invited. Try a different address.";
  }
  return (
    shared(d) ?? d.message ?? "We couldn't send this invite. Nothing was changed. Check the address and try again."
  );
}

/** Change a role. */
export function changeRoleError(error: unknown): string {
  const d = detailOf(error);
  switch (d.code) {
    case "last_admin":
      return LAST_ADMIN_CHANGE;
    case "own_role":
      return "You can't change your own role. Ask another Admin to do it.";
    case "member_removed":
      return "This person's access has already been removed, so their role can't change.";
    default:
      return shared(d) ?? d.message ?? "We couldn't change this role. Nothing was changed. Try again.";
  }
}

/** Remove a member. */
export function removeError(error: unknown): string {
  const d = detailOf(error);
  switch (d.code) {
    case "last_admin":
      return LAST_ADMIN_REMOVE;
    case "former_member":
      return "Former employees keep read-only access to their documents, so they can't be removed.";
    default:
      return shared(d) ?? d.message ?? "We couldn't remove this person. Nothing was changed. Try again.";
  }
}
