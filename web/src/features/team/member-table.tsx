"use client";

// C-04: the team table (v2 canvas "Team and roles"). Each row offers only what the server would allow;
// the confirm dialogs live in team-view.tsx.
import { Avatar, Button, TABLE, Tag, cx } from "@/components/ui";
import type { Schemas } from "@/lib/api/client";

import { memberName, roleLabel, rowActions, statusLabel } from "./helpers";
import type { StaffRoleValue } from "./helpers";

type Member = Schemas["MemberOut"];

export function MemberTable({
  members,
  selfMembershipId,
  onChangeRole,
  onRemove,
}: {
  members: Member[];
  selfMembershipId: string | undefined;
  onChangeRole: (member: Member, to: StaffRoleValue) => void;
  onRemove: (member: Member) => void;
}) {
  return (
    <div className={TABLE.wrap}>
      <table className={cx(TABLE.table, "min-w-[640px]")}>
        <caption className="sr-only">Everyone on your team, with their role and status</caption>
        <thead>
          <tr>
            <th scope="col" className={TABLE.th}>
              Person
            </th>
            <th scope="col" className={TABLE.th}>
              Role
            </th>
            <th scope="col" className={TABLE.th}>
              Status
            </th>
            <th scope="col" className={TABLE.th}>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {members.map((m) => {
            // Someone who hasn't accepted their invite is shown by the email they were invited at.
            const name = m.status === "invited" ? null : memberName(m);
            const actions = rowActions(m, members, selfMembershipId);
            const isSelf = m.id === selfMembershipId;
            const who = name ?? m.email;
            const former = m.status === "former";
            return (
              <tr key={m.id} className="[&:last-child>td]:border-b-0">
                <td className={TABLE.td}>
                  <span className="flex min-w-0 items-center gap-3">
                    <Avatar name={who} />
                    <span className="flex min-w-0 flex-col">
                      <span className={cx("font-medium", former ? "text-ink-soft" : "text-ink")}>
                        {who}
                        {isSelf && <span className="ml-1.5 text-[13px] font-normal text-ink-muted">(you)</span>}
                      </span>
                      {name && <span className="text-note break-all">{m.email}</span>}
                    </span>
                  </span>
                </td>
                <td className={cx(TABLE.td, former && "text-ink-soft")}>{former ? "Read-only" : roleLabel(m.role)}</td>
                <td className={TABLE.td}>
                  {/* Normal is quiet, the exception is tagged (TR3). */}
                  {m.status === "active" ? (
                    <span className="text-sm text-ink-muted">Active</span>
                  ) : (
                    <Tag tone={m.status === "invited" ? "outline" : "quiet"}>{statusLabel(m.status)}</Tag>
                  )}
                </td>
                <td className={TABLE.td}>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {actions.changeTo && (
                      <Button
                        size="sm"
                        variant="secondary"
                        aria-label={`Make ${who} ${actions.changeTo === "admin" ? "an Admin" : "a Payroll Manager"}`}
                        onClick={() => onChangeRole(m, actions.changeTo as StaffRoleValue)}
                      >
                        {actions.changeTo === "admin" ? "Make Admin" : "Make Payroll Manager"}
                      </Button>
                    )}
                    {actions.canRemove && (
                      <Button
                        size="sm"
                        variant="quiet"
                        aria-label={`${m.status === "invited" ? "Cancel invite for" : "Remove"} ${who}`}
                        onClick={() => onRemove(m)}
                      >
                        {m.status === "invited" ? "Cancel invite" : "Remove"}
                      </Button>
                    )}
                    {actions.note && <span className="max-w-56 text-right text-[13px] leading-[18px] text-ink-muted">{actions.note}</span>}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
