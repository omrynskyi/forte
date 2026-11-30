"use client";

// C-04: "Your team" table (design: Admin-Team). Each row offers only what the server would allow;
// the confirm dialogs live in team-view.tsx.
import { Button, StatusPill } from "@/components/ui";
import type { Schemas } from "@/lib/api/client";

import { memberName, roleLabel, rowActions, statusLabel } from "./helpers";
import type { StaffRoleValue } from "./helpers";

type Member = Schemas["MemberOut"];

const TH = "border-b-2 border-ink px-3 pb-3 text-left text-xs font-normal uppercase tracking-[0.12em] text-ink-muted";
const TD = "border-b border-line px-3 py-3 align-middle text-base";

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
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] border-collapse">
        <caption className="sr-only">Everyone on your team, with their role and status</caption>
        <thead>
          <tr>
            <th scope="col" className={TH}>
              Name
            </th>
            <th scope="col" className={TH}>
              Email
            </th>
            <th scope="col" className={TH}>
              Role
            </th>
            <th scope="col" className={TH}>
              Status
            </th>
            <th scope="col" className={TH}>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {members.map((m) => {
            const name = memberName(m);
            const actions = rowActions(m, members, selfMembershipId);
            const isSelf = m.id === selfMembershipId;
            const who = name ?? m.email;
            return (
              <tr key={m.id}>
                <td className={TD}>
                  {name ? <strong>{name}</strong> : <span className="text-ink-muted">No name yet</span>}
                  {isSelf && <span className="ml-2 text-[13px] text-ink-muted">(you)</span>}
                </td>
                <td className={`${TD} text-ink-soft`}>{m.email}</td>
                <td className={TD}>{roleLabel(m.role)}</td>
                <td className={TD}>
                  <StatusPill current={m.status === "active"}>{statusLabel(m.status)}</StatusPill>
                </td>
                <td className={TD}>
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
                    {actions.note && <span className="max-w-64 text-right text-[13px] leading-[18px] text-ink-muted">{actions.note}</span>}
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
