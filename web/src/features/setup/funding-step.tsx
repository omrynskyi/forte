"use client";

import { useState } from "react";

import { Banner, Button, Select, StatusPill, TextField } from "@/components/ui";
import { $api, apiErrorCode, apiErrorMessage, type Schemas } from "@/lib/api/client";

import {
  digitsOnly,
  emptyFundingForm,
  hasErrors,
  toFundingBody,
  validateFundingForm,
  visibleErrors,
  type FundingForm,
} from "./helpers";
import { FIELD_GRID, StepCard } from "./step-card";

/** The server's own reason ("That routing number isn't valid.") when the bank check said no. */
function failureText(error: unknown): { title: string; body: string } {
  if (apiErrorCode(error) === "bank_verification_failed") {
    return { title: "The bank couldn't verify this account", body: apiErrorMessage(error) };
  }
  return { title: "We couldn't save this account", body: apiErrorMessage(error) };
}

/** Step 2. PUT /api/company/funding-account; a new verified account replaces the old one. */
export function FundingStep({
  account,
  onSaved,
  onContinue,
}: {
  account: Schemas["BankAccountOut"] | null;
  onSaved: () => void;
  onContinue: () => void;
}) {
  const save = $api.useMutation("put", "/api/company/funding-account");
  const [form, setForm] = useState<FundingForm>(emptyFundingForm);
  const [touched, setTouched] = useState<ReadonlySet<"routing" | "account">>(new Set());
  const [submitted, setSubmitted] = useState(false);
  const [replacing, setReplacing] = useState(account === null);

  const errors = visibleErrors(validateFundingForm(form), touched, submitted);
  const set = <K extends keyof FundingForm>(key: K, value: FundingForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    if (save.error) save.reset();
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    setSubmitted(true);
    if (hasErrors(validateFundingForm(form))) return;
    save.mutate(
      { body: toFundingBody(form) },
      {
        onSuccess: () => {
          setForm(emptyFundingForm());
          setSubmitted(false);
          setTouched(new Set());
          setReplacing(false);
          onSaved();
        },
      },
    );
  };

  const failure = save.error ? failureText(save.error) : null;

  return (
    <StepCard
      step="funding"
      title="Funding bank account"
      lead="This is the account payroll is paid from. Money only moves after you approve a run."
    >
      {account && !replacing ? (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-4 rounded-md border border-line bg-card p-4">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="font-bold">
                {account.account_type === "savings" ? "Savings" : "Checking"} account ending {account.account_last4}
              </span>
              <span className="text-[13px] leading-[18px] text-ink-muted">Routing number {account.routing_number}</span>
            </div>
            <StatusPill current>Verified</StatusPill>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <Button variant="primary" onClick={onContinue}>
              Continue
            </Button>
            <Button variant="quiet" onClick={() => setReplacing(true)}>
              Use a different account
            </Button>
          </div>
        </div>
      ) : (
        <>
          {failure && (
            <Banner tone="alert" title={failure.title}>
              {failure.body} Check the numbers and try again.
            </Banner>
          )}
          <form noValidate onSubmit={submit} className="flex flex-col gap-6">
            <div className={FIELD_GRID}>
              <TextField
                label="Routing number"
                value={form.routing}
                onChange={(e) => set("routing", digitsOnly(e.target.value, 9))}
                onBlur={() => setTouched((t) => new Set(t).add("routing"))}
                error={errors.routing}
                inputMode="numeric"
                autoComplete="off"
                hint="Nine digits. Demo number: 110000000."
              />
              <TextField
                label="Account number"
                value={form.account}
                onChange={(e) => set("account", digitsOnly(e.target.value, 17))}
                onBlur={() => setTouched((t) => new Set(t).add("account"))}
                error={errors.account}
                inputMode="numeric"
                autoComplete="off"
                hint="We encrypt it and only show the last four."
              />
              <Select
                label="Account type"
                value={form.type}
                onChange={(e) => set("type", e.target.value as FundingForm["type"])}
                options={[
                  { value: "checking", label: "Checking" },
                  { value: "savings", label: "Savings" },
                ]}
              />
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <Button type="submit" variant="primary" disabled={save.isPending}>
                {save.isPending ? "Verifying with your bank…" : "Verify and continue"}
              </Button>
              {account && (
                <Button variant="quiet" onClick={() => setReplacing(false)} disabled={save.isPending}>
                  Keep the current account
                </Button>
              )}
            </div>
          </form>
        </>
      )}
    </StepCard>
  );
}
