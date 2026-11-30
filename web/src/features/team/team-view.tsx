"use client";

/**
 * Team (C-04, v2 canvas "Team and roles"): the team table first, invite an Admin or Payroll
 * Manager beside it, what each role can do behind a disclosure, and with change-role and remove (both confirmed). The server enforces the
 * rules (last Admin, own role, former employees); the page also keeps the obvious ones out of reach
 * and shows the server's reason in plain language when it still says no.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Banner, ConfirmDialog, EmptyState, ErrorState, LoadingState, PageHeader, Segmented } from "@/components/ui";
import { $api } from "@/lib/api/client";
import type { Schemas } from "@/lib/api/client";
import { useMe } from "@/lib/session";

import {
  ROLE_DESCRIPTIONS,
  changeRoleError,
  removeError,
  removeText,
  removeTitle,
  removedMessage,
  roleChangeText,
  roleChangeTitle,
  roleChangedMessage,
  sortMembers,
  soleAdminHint,
  teamCountText,
  visibleMembers,
} from "./helpers";
import type { StaffRoleValue } from "./helpers";
import { InviteForm } from "./invite-form";
import { MemberTable } from "./member-table";

type Member = Schemas["MemberOut"];
type Pending = { kind: "role"; member: Member; to: StaffRoleValue } | { kind: "remove"; member: Member };

export function TeamView() {
  const queryClient = useQueryClient();
  const me = useMe();
  const list = $api.useQuery("get", "/api/members", {});
  const { data, isPending, error: loadError } = list;
  const retry = () => void list.refetch();
  const changeRole = $api.useMutation("patch", "/api/members/{membership_id}");
  const remove = $api.useMutation("delete", "/api/members/{membership_id}");

  const [pending, setPending] = useState<Pending | null>(null);
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const selfId = me.data?.membership?.id;
  const busy = changeRole.isPending || remove.isPending;
  const error = pending?.kind === "role" ? changeRole.error : remove.error;

  const refresh = () => void queryClient.invalidateQueries({ queryKey: $api.queryOptions("get", "/api/members", {}).queryKey });

  const ask = (next: Pending) => {
    changeRole.reset();
    remove.reset();
    setNotice(null);
    setPending(next);
    setOpen(true);
  };

  const close = () => {
    if (busy) return;
    setOpen(false);
  };

  const confirm = () => {
    if (!pending || busy) return;
    if (pending.kind === "role") {
      const { member, to } = pending;
      changeRole.mutate(
        { params: { path: { membership_id: member.id } }, body: { role: to } },
        {
          onSuccess: () => {
            setNotice(roleChangedMessage(member, to));
            setOpen(false);
            refresh();
          },
          // The list may be stale (someone else changed it), so a failed change refreshes it too.
          onError: refresh,
        },
      );
    } else {
      const { member } = pending;
      remove.mutate(
        { params: { path: { membership_id: member.id } } },
        {
          onSuccess: () => {
            setNotice(removedMessage(member));
            setOpen(false);
            refresh();
          },
          onError: refresh,
        },
      );
    }
  };

  const members = data ? sortMembers(visibleMembers(data)) : undefined;
  const hint = members ? soleAdminHint(members, selfId) : null;

  const [show, setShow] = useState<"all" | "staff" | "former">("all");
  const shown = members?.filter((m) =>
    show === "staff" ? m.role !== "employee" && m.status !== "former" : show === "former" ? m.status === "former" : true,
  );

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Team"
        lead={
          <>
            Who can sign in, and what each person can do. <strong className="font-medium text-ink">Only Admins approve payroll.</strong>
          </>
        }
      />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <section aria-labelledby="team-heading" className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="team-heading" className="text-heading m-0">
              {members && members.length > 0 ? teamCountText(members) : "Your team"}
            </h2>
            {members && members.length > 0 && (
              <Segmented
                label="Show"
                value={show}
                onChange={setShow}
                options={[
                  { value: "all", label: "Everyone" },
                  { value: "staff", label: "Admins and managers" },
                  { value: "former", label: "Former" },
                ]}
              />
            )}
          </div>

          {notice && <Banner tone="info" title={notice} />}

          {isPending ? (
            <LoadingState label="Loading your team" />
          ) : loadError ? (
            <ErrorState error={loadError} onRetry={retry} title="We couldn't load your team" />
          ) : members && members.length === 0 ? (
            <EmptyState title="No one on your team yet" level={3}>
              Invite a Payroll Manager or another Admin to get started.
            </EmptyState>
          ) : shown && shown.length === 0 ? (
            <EmptyState title="No one here" level={3}>
              Try a different filter.
            </EmptyState>
          ) : (
            shown && (
              <MemberTable
                members={shown}
                selfMembershipId={selfId}
                onChangeRole={(member, to) => ask({ kind: "role", member, to })}
                onRemove={(member) => ask({ kind: "remove", member })}
              />
            )
          )}

          <p className="text-note m-0">
            Employees are managed on their employee record. To stop paying someone, use End employment there. Every role
            change is written to the audit log.
          </p>

          <details className="group rounded-md bg-paper-alt px-5 py-4">
            <summary className="flex min-h-8 cursor-pointer items-center text-[15px] font-medium text-ink">What can each role do?</summary>
            <dl className="m-0 mt-3 grid gap-4 sm:grid-cols-3">
              {ROLE_DESCRIPTIONS.map((r) => (
                <div key={r.role} className="flex flex-col gap-1">
                  <dt className="text-[15px] font-medium text-ink">{r.title}</dt>
                  <dd className="m-0 text-sm text-ink-soft">{r.text}</dd>
                </div>
              ))}
            </dl>
          </details>
        </section>

        <aside className="flex min-w-0 flex-col gap-6">
          <InviteForm onInvited={(email) => setNotice(`Invite sent to ${email}. They can sign in from the email.`)} />
          {hint && (
            <Banner tone="info" title="You're the only Admin">
              {hint}
            </Banner>
          )}
        </aside>
      </div>

      <ConfirmDialog
        open={open}
        title={pending ? (pending.kind === "role" ? roleChangeTitle(pending.member, pending.to) : removeTitle(pending.member)) : ""}
        confirmLabel={
          pending?.kind === "role"
            ? busy
              ? "Saving…"
              : pending.to === "admin"
                ? "Make Admin"
                : "Make Payroll Manager"
            : busy
              ? "Removing…"
              : pending?.member.status === "invited"
                ? "Cancel invite"
                : "Remove"
        }
        cancelLabel={pending?.kind === "remove" && pending.member.status === "invited" ? "Keep invite" : "Cancel"}
        busy={busy}
        onConfirm={confirm}
        onCancel={close}
      >
        <div className="flex flex-col gap-4">
          {error && (
            <Banner tone="alert" title={pending?.kind === "role" ? "We couldn't change this role" : "We couldn't remove this person"}>
              {pending?.kind === "role" ? changeRoleError(error) : removeError(error)}
            </Banner>
          )}
          {pending && <p className="m-0">{pending.kind === "role" ? roleChangeText(pending.to) : removeText(pending.member)}</p>}
        </div>
      </ConfirmDialog>
    </div>
  );
}
