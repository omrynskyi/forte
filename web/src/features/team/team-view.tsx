"use client";

/**
 * Team and roles (C-04, design: Admin-Team): what each role can do, invite an Admin or Payroll
 * Manager, and the team table with change-role and remove (both confirmed). The server enforces the
 * rules (last Admin, own role, former employees); the page also keeps the obvious ones out of reach
 * and shows the server's reason in plain language when it still says no.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Banner, Card, ConfirmDialog, ErrorState, LoadingState, PageHeader } from "@/components/ui";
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

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-10">
      <PageHeader
        eyebrow="Team and roles"
        title="Who can do what"
        lead="Three roles, kept apart on purpose. Only you can approve payroll."
      />

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(240px,100%),1fr))] gap-6">
        {ROLE_DESCRIPTIONS.map((r) => (
          <Card key={r.role} tone="muted" title={r.title}>
            <p className="m-0">{r.text}</p>
          </Card>
        ))}
      </div>

      <InviteForm onInvited={(email) => setNotice(`Invite sent to ${email}. They can sign in from the email.`)} />

      <section aria-labelledby="team-heading" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="team-heading" className="text-heading m-0">
            Your team
          </h2>
          {members && members.length > 0 && <p className="text-note m-0">{teamCountText(members)}</p>}
        </div>

        {notice && <Banner tone="info" title={notice} />}

        {isPending ? (
          <LoadingState label="Loading your team" />
        ) : loadError ? (
          <ErrorState error={loadError} onRetry={retry} title="We couldn't load your team" />
        ) : members && members.length === 0 ? (
          <div className="rounded-md bg-paper-alt p-8">
            <h3 className="text-heading m-0">No one on your team yet</h3>
            <p className="mt-3 mb-0 text-ink-soft">Invite a Payroll Manager or another Admin above to get started.</p>
          </div>
        ) : (
          members && (
            <>
              <MemberTable
                members={members}
                selfMembershipId={selfId}
                onChangeRole={(member, to) => ask({ kind: "role", member, to })}
                onRemove={(member) => ask({ kind: "remove", member })}
              />
              {hint && <p className="m-0 max-w-3xl text-base text-ink-soft">{hint}</p>}
            </>
          )
        )}

        <p className="text-note m-0">
          Every role change is written to the audit log with who made it and when. To stop paying someone, use End
          employment on their record. People on payroll can&apos;t be removed here.
        </p>
      </section>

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
