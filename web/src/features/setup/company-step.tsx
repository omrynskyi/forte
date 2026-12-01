"use client";

import { useState } from "react";

import { focusFirstInvalid } from "@/components/ui/focus-invalid";
import { Banner, Button, TextField } from "@/components/ui";
import { $api, apiErrorMessage, type Schemas } from "@/lib/api/client";

import {
  companyFormFrom,
  formatEinInput,
  hasErrors,
  toCompanyCreate,
  toCompanyUpdate,
  validateCompanyForm,
  visibleErrors,
  type CompanyForm,
} from "./helpers";
import { FIELD_GRID, StepCard } from "./step-card";

/** Step 1. POST /api/companies the first time, PATCH /api/company once the company exists. */
export function CompanyStep({
  company,
  onSaved,
}: {
  company: Schemas["CompanyOut"] | null;
  onSaved: (company: Schemas["CompanyOut"]) => void;
}) {
  const create = $api.useMutation("post", "/api/companies");
  const update = $api.useMutation("patch", "/api/company");
  const [form, setForm] = useState<CompanyForm>(() => companyFormFrom(company));
  const [touched, setTouched] = useState<ReadonlySet<keyof CompanyForm>>(new Set());
  const [submitted, setSubmitted] = useState(false);

  const exists = company !== null;
  const mutation = exists ? update : create;
  const errors = visibleErrors(validateCompanyForm(form, exists), touched, submitted);

  const set = <K extends keyof CompanyForm>(key: K, value: CompanyForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    if (mutation.error) mutation.reset();
  };
  const blur = (key: keyof CompanyForm) => setTouched((t) => new Set(t).add(key));

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (mutation.isPending) return;
    setSubmitted(true);
    if (hasErrors(validateCompanyForm(form, exists))) {
      focusFirstInvalid(event.currentTarget);
      return;
    }
    const options = { onSuccess: onSaved };
    if (exists) update.mutate({ body: toCompanyUpdate(form) }, options);
    else create.mutate({ body: toCompanyCreate(form) }, options);
  };

  return (
    <StepCard
      step="company"
      title="Your company"
      lead="This is how your business appears on every paystub."
    >
      {mutation.error && (
        <Banner tone="alert" title="We couldn't save your company">
          {apiErrorMessage(mutation.error)}
        </Banner>
      )}
      <form noValidate onSubmit={submit} className="flex flex-col gap-6">
        <div className={FIELD_GRID}>
          <TextField
            label="Legal name"
            value={form.legalName}
            onChange={(e) => set("legalName", e.target.value)}
            onBlur={() => blur("legalName")}
            error={errors.legalName}
            autoComplete="organization"
          />
          <TextField
            label="EIN"
            value={form.ein}
            onChange={(e) => set("ein", formatEinInput(e.target.value))}
            onBlur={() => blur("ein")}
            error={errors.ein}
            inputMode="numeric"
            placeholder={exists ? `Ending ${company.ein_last4}` : "84-1234567"}
            hint={
              exists
                ? `On file: ending ${company.ein_last4}. Leave blank to keep it.`
                : "Nine digits. We encrypt it and only show the last four."
            }
            autoComplete="off"
          />
          <TextField
            label="Street address"
            value={form.line1}
            onChange={(e) => set("line1", e.target.value)}
            onBlur={() => blur("line1")}
            error={errors.line1}
            autoComplete="address-line1"
          />
          <TextField
            label="Suite or unit (optional)"
            value={form.line2}
            onChange={(e) => set("line2", e.target.value)}
            autoComplete="address-line2"
          />
          <TextField
            label="City"
            value={form.city}
            onChange={(e) => set("city", e.target.value)}
            onBlur={() => blur("city")}
            error={errors.city}
            autoComplete="address-level2"
          />
          <TextField label="State" value="California" readOnly hint="Forté supports California only for now." />
          <TextField
            label="ZIP code"
            value={form.zip}
            onChange={(e) => set("zip", e.target.value.replace(/[^\d-]/g, "").slice(0, 10))}
            onBlur={() => blur("zip")}
            error={errors.zip}
            inputMode="numeric"
            autoComplete="postal-code"
          />
        </div>
        <div className="flex">
          <Button type="submit" variant="primary" loading={mutation.isPending}>
            Save and continue
          </Button>
        </div>
      </form>
    </StepCard>
  );
}
