"use client";

// C-04: "Invite someone" (design: Admin-Team). Admins invite Admins and Payroll Managers (D17).
// Employees are added from the Employees page, which also creates their record.
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Banner, Button, Select, TextField } from "@/components/ui";
import { $api } from "@/lib/api/client";

import { INVITE_ROLES, hasErrors, inviteError, toInviteBody, validateInvite } from "./helpers";
import type { InviteForm as Form, StaffRoleValue } from "./helpers";

export function InviteForm({ onInvited }: { onInvited: (email: string) => void }) {
  const queryClient = useQueryClient();
  const invite = $api.useMutation("post", "/api/members/invite");
  const [form, setForm] = useState<Form>({ email: "", role: "payroll_manager" });
  const [touched, setTouched] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const found = validateInvite(form);
  const error = touched || submitted ? found.email : undefined;
  const roleHint = INVITE_ROLES.find((r) => r.value === form.role)?.hint;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (invite.isPending) return;
    setSubmitted(true);
    if (hasErrors(found)) return;
    const email = form.email.trim();
    invite.mutate(
      { body: toInviteBody(form) },
      {
        onSuccess: () => {
          setForm((f) => ({ ...f, email: "" }));
          setTouched(false);
          setSubmitted(false);
          onInvited(email);
          void queryClient.invalidateQueries({ queryKey: $api.queryOptions("get", "/api/members", {}).queryKey });
        },
      },
    );
  };

  return (
    <section
      aria-labelledby="invite-heading"
      className="box-border flex flex-col gap-6 rounded-lg bg-paper-alt p-6 sm:p-8"
    >
      <div className="flex flex-col gap-2">
        <h2 id="invite-heading" className="text-heading m-0">
          Invite someone
        </h2>
        <p className="m-0 text-ink-soft">
          They get an email with a link to sign in. To add an employee, use the Employees page.
        </p>
      </div>
      {invite.error && (
        <Banner tone="alert" title="We couldn't send this invite">
          {inviteError(invite.error)}
        </Banner>
      )}
      <form noValidate onSubmit={submit} className="flex flex-col gap-6">
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(240px,100%),1fr))] items-start gap-6">
          <TextField
            label="Email"
            type="email"
            value={form.email}
            placeholder="name@larkspurbakery.example"
            onChange={(e) => {
              setForm((f) => ({ ...f, email: e.target.value }));
              if (invite.error) invite.reset();
            }}
            onBlur={() => setTouched(true)}
            error={error}
            autoComplete="off"
          />
          <Select
            label="Role"
            value={form.role}
            onChange={(e) => setForm((f) => ({ ...f, role: e.target.value as StaffRoleValue }))}
            options={INVITE_ROLES.map((r) => ({ value: r.value, label: r.label }))}
            hint={roleHint}
          />
        </div>
        <div className="flex">
          <Button type="submit" variant="primary" disabled={invite.isPending}>
            {invite.isPending ? "Sending invite…" : "Send invite"}
          </Button>
        </div>
      </form>
    </section>
  );
}
