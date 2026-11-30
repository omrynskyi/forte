"use client";

/**
 * D-03: the three forms (about you, taxes, direct deposit). The onboarding wizard and the account
 * page both use them, so a field means the same thing in both places.
 *
 *   variant="wizard"  pinned footer with Continue + Back (phone onboarding, design Emp-Onboard-*)
 *   variant="inline"  buttons under the fields with Save + Cancel (account page)
 *
 * Each form validates, calls its endpoint, refreshes the session (so `onboarding` flags and the
 * profile are current), then calls `onSaved`. Server errors show inline: the SSN/date of birth
 * message under its field, a bank verification reason under routing or account number.
 * Paper check and deposit hold are cut (D3), so neither appears here.
 */
import { useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";

import { Banner, Button, DateField, MoneyField, RadioGroup, Select, TextField, cx } from "@/components/ui";
import { $api, apiErrorCode, apiErrorMessage } from "@/lib/api/client";
import type { Schemas } from "@/lib/api/client";

import {
  CA_STATUS_LABELS,
  FED_STATUS_LABELS,
  MAX_CA_ALLOWANCES,
  bankFailureField,
  caStatusFor,
  digitsOnly,
  emptyBankForm,
  formatSsnInput,
  personalErrorField,
  personalFormFromProfile,
  toBankBody,
  toPersonalBody,
  toWithholdingBody,
  validateBank,
  validatePersonal,
  validateWithholding,
  withholdingFormFromProfile,
} from "./helpers";
import type {
  AccountType,
  BankErrors,
  BankForm as BankFormState,
  CaStatus,
  FedStatus,
  PersonalErrors,
  PersonalForm as PersonalFormState,
  WithholdingErrors,
  WithholdingForm as WithholdingFormState,
} from "./helpers";

export type Profile = Schemas["ProfileOut"];
export type FormVariant = "wizard" | "inline";

type FormProps = {
  variant: FormVariant;
  submitLabel: string;
  /** Wizard: "Back". Inline: "Cancel". Omit for no secondary button. */
  secondaryLabel?: string;
  onSecondary?: () => void;
  /** Called after the save succeeded and the session was refreshed. */
  onSaved: () => void | Promise<void>;
};

function todayIso(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** After any save: the onboarding flags (`/api/auth/me`), the profile and the home page are stale. */
export async function refreshSession(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: $api.queryOptions("get", "/api/auth/me", {}).queryKey }),
    queryClient.invalidateQueries({ queryKey: $api.queryOptions("get", "/api/me/profile", {}).queryKey }),
    queryClient.invalidateQueries({ queryKey: $api.queryOptions("get", "/api/me/home", {}).queryKey }),
  ]);
}

// ---------------------------------------------------------------- layout

function FormShell({
  variant,
  submitLabel,
  secondaryLabel,
  onSecondary,
  busy,
  onSubmit,
  banner,
  children,
}: Pick<FormProps, "variant" | "submitLabel" | "secondaryLabel" | "onSecondary"> & {
  busy: boolean;
  onSubmit: (e: FormEvent) => void | Promise<void>;
  banner?: ReactNode;
  children: ReactNode;
}) {
  const wizard = variant === "wizard";
  const formRef = useRef<HTMLFormElement>(null);
  // A failed save (client or server validation) leaves the keyboard on the button; move it to the
  // first field that has an error so a keyboard or screen-reader user lands on the problem.
  async function submitAndFocusError(e: FormEvent) {
    await onSubmit(e);
    requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
  }
  const buttons = (
    <>
      <Button type="submit" variant="primary" disabled={busy}>
        {busy ? "Saving…" : submitLabel}
      </Button>
      {secondaryLabel && (
        <Button variant="quiet" onClick={onSecondary} disabled={busy}>
          {secondaryLabel}
        </Button>
      )}
    </>
  );
  return (
    <form ref={formRef} noValidate onSubmit={submitAndFocusError} className={cx("flex min-w-0 flex-col", wizard && "flex-1")}>
      <div className={cx("flex flex-col gap-5", wizard && "flex-1 px-5 pb-6")}>
        {banner}
        {children}
      </div>
      {wizard ? (
        <div className="sticky bottom-0 z-10 flex items-center gap-3 border-t border-line bg-card px-5 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
          {buttons}
        </div>
      ) : (
        <div className="mt-6 flex items-center gap-3">{buttons}</div>
      )}
    </form>
  );
}

function Checkbox({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="flex min-h-11 cursor-pointer items-start gap-3">
        <input
          id={id}
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          aria-describedby={hint ? `${id}-hint` : undefined}
          className="mt-0.5 size-[18px] shrink-0 accent-[var(--ink)]"
        />
        <span className="text-[15px] font-medium text-ink">{label}</span>
      </label>
      {hint && (
        <p id={`${id}-hint`} className="text-note m-0 ml-8">
          {hint}
        </p>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-5 border-t border-line pt-5">
      <h2 className="text-subtitle m-0">{title}</h2>
      {children}
    </section>
  );
}

// ---------------------------------------------------------------- step 1: about you

/** Legal name, date of birth, SSN and a California address (PUT /api/me/personal). */
export function PersonalInfoForm({ profile, onSaved, ...shell }: FormProps & { profile: Profile }) {
  const queryClient = useQueryClient();
  const save = $api.useMutation("put", "/api/me/personal");
  const [form, setForm] = useState<PersonalFormState>(() => personalFormFromProfile(profile));
  const [errors, setErrors] = useState<PersonalErrors>({});
  const [busy, setBusy] = useState(false);
  const [showSsn, setShowSsn] = useState(false);

  const set = <K extends keyof PersonalFormState>(key: K, value: PersonalFormState[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
    save.reset();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const found = validatePersonal(form, todayIso());
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    try {
      await save.mutateAsync({ body: toPersonalBody(form) });
      await refreshSession(queryClient);
      await onSaved();
    } catch {
      // The message is shown from save.error below.
    } finally {
      setBusy(false);
    }
  };

  const serverField = personalErrorField(apiErrorCode(save.error));
  const serverMessage = save.error ? apiErrorMessage(save.error) : undefined;
  const fieldError = (key: keyof PersonalFormState) =>
    errors[key] ?? (serverField === key ? serverMessage : undefined);

  const ssnOnFile = profile.ssn_last4;
  return (
    <FormShell
      {...shell}
      busy={busy}
      onSubmit={submit}
      banner={
        save.error && !serverField ? (
          <Banner tone="alert" title="We couldn't save this">
            {serverMessage}
          </Banner>
        ) : undefined
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <TextField
          label="Legal first name"
          value={form.firstName}
          onChange={(e) => set("firstName", e.target.value)}
          error={errors.firstName}
          autoComplete="given-name"
        />
        <TextField
          label="Legal last name"
          value={form.lastName}
          onChange={(e) => set("lastName", e.target.value)}
          error={errors.lastName}
          autoComplete="family-name"
        />
      </div>
      <DateField
        label="Date of birth"
        value={form.dob}
        onChange={(v) => set("dob", v)}
        error={fieldError("dob")}
        autoComplete="bday"
      />
      <div className="flex flex-col gap-2">
        <TextField
          label="Social Security number"
          type={showSsn ? "text" : "password"}
          inputMode="numeric"
          autoComplete="off"
          maxLength={11}
          placeholder="123-45-6789"
          value={form.ssn}
          onChange={(e) => set("ssn", formatSsnInput(e.target.value))}
          error={fieldError("ssn")}
          hint={
            ssnOnFile
              ? `Ending in ${ssnOnFile} on file. Enter all nine digits again to save changes.`
              : "We encrypt it. Only your Admin and the Payroll Managers who run payroll can see it, and every view is logged."
          }
        />
        <Button variant="quiet" className="-ml-2 self-start" onClick={() => setShowSsn((s) => !s)}>
          {showSsn ? "Hide SSN" : "Show SSN"}
        </Button>
      </div>
      <TextField
        label="Home address"
        value={form.line1}
        onChange={(e) => set("line1", e.target.value)}
        error={errors.line1}
        hint="California addresses only."
        autoComplete="address-line1"
      />
      <TextField
        label="Apartment, suite (optional)"
        value={form.line2}
        onChange={(e) => set("line2", e.target.value)}
        autoComplete="address-line2"
      />
      <div className="grid grid-cols-[1fr_7.5rem] gap-3">
        <TextField
          label="City"
          value={form.city}
          onChange={(e) => set("city", e.target.value)}
          error={errors.city}
          autoComplete="address-level2"
        />
        <TextField
          label="ZIP"
          inputMode="numeric"
          maxLength={10}
          value={form.zip}
          onChange={(e) => set("zip", e.target.value.replace(/[^\d-]/g, ""))}
          error={errors.zip}
          autoComplete="postal-code"
        />
      </div>
    </FormShell>
  );
}

// ---------------------------------------------------------------- step 2: taxes

/** Simplified W-4 + DE 4 (PUT /api/me/withholding). */
export function WithholdingForm({ profile, onSaved, ...shell }: FormProps & { profile: Profile }) {
  const queryClient = useQueryClient();
  const save = $api.useMutation("put", "/api/me/withholding");
  const [form, setForm] = useState<WithholdingFormState>(() => withholdingFormFromProfile(profile.withholding));
  const [errors, setErrors] = useState<WithholdingErrors>({});
  const [busy, setBusy] = useState(false);

  const set = <K extends keyof WithholdingFormState>(key: K, value: WithholdingFormState[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
    save.reset();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const found = validateWithholding(form);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    try {
      await save.mutateAsync({ body: toWithholdingBody(form) });
      await refreshSession(queryClient);
      await onSaved();
    } catch {
      // Shown from save.error.
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormShell
      {...shell}
      busy={busy}
      onSubmit={submit}
      banner={
        save.error ? (
          <Banner tone="alert" title="We couldn't save this">
            {apiErrorMessage(save.error)}
          </Banner>
        ) : undefined
      }
    >
      <RadioGroup
        legend="Filing status"
        name="fed-filing-status"
        value={form.fedStatus}
        onChange={(v) => {
          const fed = v as FedStatus;
          setForm((f) => ({ ...f, fedStatus: fed, caStatus: caStatusFor(fed) }));
          save.reset();
        }}
        options={(Object.keys(FED_STATUS_LABELS) as FedStatus[]).map((value) => ({
          value,
          label: FED_STATUS_LABELS[value],
        }))}
      />
      <Checkbox
        label="I have more than one job (or my spouse works)"
        hint="We take a little more tax from each paycheck so you don't owe at filing time."
        checked={form.multipleJobs}
        onChange={(v) => set("multipleJobs", v)}
      />
      <MoneyField
        label="Dependents and other credits (W-4 step 3)"
        value={form.dependents}
        onChange={(v) => set("dependents", v)}
        error={errors.dependents}
        hint="A yearly dollar amount. Leave it at zero if you're not sure."
      />
      <MoneyField
        label="Extra federal tax per paycheck"
        value={form.fedExtra}
        onChange={(v) => set("fedExtra", v)}
        error={errors.fedExtra}
        hint="Optional."
      />

      <Section title="California (DE 4)">
        <Select
          label="California filing status"
          value={form.caStatus}
          onChange={(e) => set("caStatus", e.target.value as CaStatus)}
          options={(Object.keys(CA_STATUS_LABELS) as CaStatus[]).map((value) => ({
            value,
            label: CA_STATUS_LABELS[value],
          }))}
        />
        <TextField
          label="Allowances"
          inputMode="numeric"
          autoComplete="off"
          maxLength={2}
          value={form.caAllowances}
          onChange={(e) => set("caAllowances", digitsOnly(e.target.value, 2))}
          error={errors.caAllowances}
          hint={`Whole number, 0 to ${MAX_CA_ALLOWANCES}. Each one lowers California tax a little.`}
        />
        <MoneyField
          label="Extra California tax per paycheck"
          value={form.caExtra}
          onChange={(v) => set("caExtra", v)}
          error={errors.caExtra}
          hint="Optional."
        />
      </Section>
    </FormShell>
  );
}

// ---------------------------------------------------------------- step 3: direct deposit

/** Routing, account number and type (PUT /api/me/bank-account). The bank's reason shows inline. */
export function BankForm({ onSaved, ...shell }: FormProps) {
  const queryClient = useQueryClient();
  const save = $api.useMutation("put", "/api/me/bank-account");
  const [form, setForm] = useState<BankFormState>(emptyBankForm);
  const [errors, setErrors] = useState<BankErrors>({});
  const [busy, setBusy] = useState(false);

  const set = <K extends keyof BankFormState>(key: K, value: BankFormState[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
    save.reset();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const found = validateBank(form);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    try {
      await save.mutateAsync({ body: toBankBody(form) });
      await refreshSession(queryClient);
      await onSaved();
    } catch {
      // Shown from save.error.
    } finally {
      setBusy(false);
    }
  };

  const failed = apiErrorCode(save.error) === "bank_verification_failed";
  const reason = save.error ? apiErrorMessage(save.error) : undefined;
  const failedField = failed && reason ? bankFailureField(reason) : undefined;

  return (
    <FormShell
      {...shell}
      busy={busy}
      onSubmit={submit}
      banner={
        save.error && !failed ? (
          <Banner tone="alert" title="We couldn't save this">
            {reason}
          </Banner>
        ) : undefined
      }
    >
      <TextField
        label="Routing number"
        inputMode="numeric"
        autoComplete="off"
        maxLength={9}
        placeholder="9 digits"
        value={form.routing}
        onChange={(e) => set("routing", digitsOnly(e.target.value, 9))}
        error={errors.routing ?? (failedField === "routing" ? reason : undefined)}
      />
      <TextField
        label="Account number"
        inputMode="numeric"
        autoComplete="off"
        maxLength={17}
        value={form.account}
        onChange={(e) => set("account", digitsOnly(e.target.value, 17))}
        error={errors.account ?? (failedField === "account" ? reason : undefined)}
        hint="We keep only the last 4 digits on screen."
      />
      <RadioGroup
        legend="Account type"
        name="account-type"
        value={form.accountType}
        onChange={(v) => set("accountType", v as AccountType)}
        options={[
          { value: "checking", label: "Checking" },
          { value: "savings", label: "Savings" },
        ]}
      />
      {shell.variant === "inline" && (
        <p className="text-note m-0">We encrypt your bank details. Only people who need them can see them.</p>
      )}
    </FormShell>
  );
}
