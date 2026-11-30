"use client";

import { useState } from "react";

import { Banner, Button, Select, TextField } from "@/components/ui";
import { $api, apiErrorMessage, type Schemas } from "@/lib/api/client";

import {
  INVITE_ROLES,
  hasErrors,
  roleLabel,
  toInviteBody,
  validateInviteForm,
  visibleErrors,
  type InviteForm,
  type InviteRole,
} from "./helpers";
import { StepCard } from "./step-card";

type Member = Schemas["MemberOut"];

/** Step 4. POST /api/members/invite. Optional: the Admin can finish without inviting anyone. */
export function InviteStep({
  members,
  invited,
  onInvited,
  onFinish,
}: {
  members: Member[] | undefined;
  invited: boolean;
  onInvited: () => void;
  onFinish: () => void;
}) {
  const invite = $api.useMutation("post", "/api/members/invite");
  const [form, setForm] = useState<InviteForm>({ email: "", role: "payroll_manager" });
  const [touched, setTouched] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const errors = visibleErrors(validateInviteForm(form), new Set(touched ? ["email" as const] : []), submitted);
  // Only the people who can sign in to the staff side; employees aren't part of this step (S3).
  const others = (members ?? []).filter((m) => m.status !== "removed" && m.status !== "former" && m.role !== "employee");
  const roleHint = INVITE_ROLES.find((r) => r.value === form.role)?.hint;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (invite.isPending) return;
    setSubmitted(true);
    if (hasErrors(validateInviteForm(form))) return;
    const email = form.email.trim();
    invite.mutate(
      { body: toInviteBody(form) },
      {
        onSuccess: () => {
          setSentTo(email);
          setForm((f) => ({ ...f, email: "" }));
          setSubmitted(false);
          setTouched(false);
          onInvited();
        },
      },
    );
  };

  return (
    <StepCard
      step="invite"
      title="Invite a Payroll Manager"
      lead="Payroll Managers prepare payroll and you approve it. They get an email to sign in."
    >
      {sentTo && (
        <Banner tone="info" title={`Invite sent to ${sentTo}`}>
          They can sign in from the email. Invite someone else, or finish setup.
        </Banner>
      )}
      {invite.error && (
        <Banner tone="alert" title="We couldn't send this invite">
          {apiErrorMessage(invite.error)}
        </Banner>
      )}

      {others.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="People on your team">
          {others.map((m) => (
            <li key={m.id} className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line py-3 last:border-b-0">
              <span className="font-medium text-ink">{m.display_name ?? m.email}</span>
              <span className="text-note">
                {roleLabel(m.role)} · {m.status === "invited" ? "Invited" : "Active"}
              </span>
            </li>
          ))}
        </ul>
      )}

      <form noValidate onSubmit={submit} className="flex flex-col gap-6">
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(260px,100%),1fr))] gap-x-4 gap-y-5">
          <TextField
            label="Email"
            type="email"
            value={form.email}
            onChange={(e) => {
              setForm((f) => ({ ...f, email: e.target.value }));
              if (invite.error) invite.reset();
            }}
            onBlur={() => setTouched(true)}
            error={errors.email}
            autoComplete="off"
          />
          <Select
            label="Role"
            value={form.role}
            onChange={(e) => setForm((f) => ({ ...f, role: e.target.value as InviteRole }))}
            options={INVITE_ROLES.map((r) => ({ value: r.value, label: r.label }))}
            hint={roleHint}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" size="sm" disabled={invite.isPending}>
            {invite.isPending ? "Sending invite…" : "Send invite"}
          </Button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
          <span className="text-note">{invited ? "You can invite more people later on the Team page." : "You can skip this and invite someone later."}</span>
          <Button variant="primary" onClick={onFinish} disabled={invite.isPending}>
            {invited ? "Finish setup" : "Skip and finish"}
          </Button>
        </div>
      </form>
    </StepCard>
  );
}
