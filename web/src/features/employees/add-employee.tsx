"use client";

// C-05 (EMP-1): add an employee. Creates the record, their first pay rate and an invite email.
// Pay is typed in dollars and sent as integer cents.
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { focusFirstInvalid } from "@/components/ui/focus-invalid";
import { Banner, Button, DateField, MoneyField, Select, TextField } from "@/components/ui";
import { $api, apiErrorMessage } from "@/lib/api/client";

import { toCreateBody, validateEmployeeForm } from "./helpers";
import type { EmployeeForm, EmployeeFormErrors, PayType } from "./helpers";

function todayIso(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function emptyForm(): EmployeeForm {
  return { firstName: "", lastName: "", email: "", jobTitle: "", hireDate: todayIso(), payType: "hourly", amount: "" };
}

export function AddEmployee({ id }: { id?: string }) {
  const queryClient = useQueryClient();
  const create = $api.useMutation("post", "/api/employees");
  const [form, setForm] = useState<EmployeeForm>(emptyForm);
  const [errors, setErrors] = useState<EmployeeFormErrors>({});
  const [invited, setInvited] = useState<string | null>(null);

  const set = <K extends keyof EmployeeForm>(key: K, value: EmployeeForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
    setInvited(null);
  };

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (create.isPending) return;
    const found = validateEmployeeForm(form);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      focusFirstInvalid(event.currentTarget);
      return;
    }
    setInvited(null);
    const email = form.email.trim();
    create.mutate(
      { body: toCreateBody(form) },
      {
        onSuccess: () => {
          setInvited(email);
          setForm(emptyForm());
          void queryClient.invalidateQueries({ queryKey: $api.queryOptions("get", "/api/employees", {}).queryKey });
        },
      },
    );
  };

  const hourly = form.payType === "hourly";

  return (
    <section id={id} className="flex flex-col gap-6 rounded-lg border border-line bg-card p-6 md:p-7" aria-labelledby="add-employee-heading">
      <div className="flex flex-col gap-1">
        <h2 id="add-employee-heading" className="text-subtitle m-0">
          Add an employee
        </h2>
        <p className="m-0 text-sm text-ink-soft">
          They get an email to finish onboarding. They enter their own address, taxes and bank details.
        </p>
      </div>

      {invited && (
        <Banner tone="info" title={`Invite sent to ${invited}`}>
          They&apos;re in the list below now. They&apos;re left out of payroll until they finish onboarding.
        </Banner>
      )}
      {create.error && (
        <Banner tone="alert" title="We couldn't add this employee">
          {apiErrorMessage(create.error)}
        </Banner>
      )}

      <form noValidate onSubmit={submit} className="flex flex-col gap-6">
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(240px,100%),1fr))] gap-x-4 gap-y-5">
          <TextField
            label="First name"
            value={form.firstName}
            onChange={(e) => set("firstName", e.target.value)}
            error={errors.firstName}
            autoComplete="off"
          />
          <TextField
            label="Last name"
            value={form.lastName}
            onChange={(e) => set("lastName", e.target.value)}
            error={errors.lastName}
            autoComplete="off"
          />
          <TextField
            label="Work email"
            type="email"
            value={form.email}
            onChange={(e) => set("email", e.target.value)}
            error={errors.email}
            hint="We send the invite here."
            autoComplete="off"
          />
          <TextField
            label="Job title"
            value={form.jobTitle}
            onChange={(e) => set("jobTitle", e.target.value)}
            error={errors.jobTitle}
            autoComplete="off"
          />
          <Select
            label="Pay type"
            value={form.payType}
            onChange={(e) => set("payType", e.target.value as PayType)}
            options={[
              { value: "hourly", label: "Hourly" },
              { value: "salary", label: "Salary" },
            ]}
          />
          <MoneyField
            label={hourly ? "Hourly rate" : "Yearly salary"}
            value={form.amount}
            onChange={(value) => set("amount", value)}
            error={errors.amount}
            hint={hourly ? "Dollars per hour, like 19.50." : "Dollars per year, like 78,000."}
          />
          <DateField
            label="Start date"
            value={form.hireDate}
            onChange={(value) => set("hireDate", value)}
            error={errors.hireDate}
            hint="This is also when the pay rate takes effect."
          />
        </div>
        <div className="flex border-t border-line pt-5">
          <Button type="submit" variant="primary" loading={create.isPending}>
            Send invite
          </Button>
        </div>
      </form>
    </section>
  );
}
