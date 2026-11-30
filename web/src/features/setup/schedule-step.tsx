"use client";

import { useState } from "react";

import { Banner, Button, DateField, RadioGroup, Select } from "@/components/ui";
import { $api, apiErrorMessage, type Schemas } from "@/lib/api/client";

import {
  LEAD_DAY_OPTIONS,
  firstPeriod,
  hasErrors,
  scheduleFormFrom,
  toScheduleBody,
  validateScheduleForm,
  visibleErrors,
  type ScheduleForm,
} from "./helpers";
import { scheduleDay, scheduleRange, pacificDeadline } from "../schedule/dates";
import { previewSchedule } from "../schedule/dates";
import { FIELD_GRID, StepCard } from "./step-card";

type Period = Schemas["PayPeriodOut"];

/** Step 3. PUT /api/company/pay-schedule. Biweekly is the only schedule (D23). */
export function ScheduleStep({
  company,
  periods,
  onSaved,
  onContinue,
}: {
  company: Schemas["CompanyOut"] | null;
  periods: Period[] | undefined;
  onSaved: (periods: Period[]) => void;
  onContinue: () => void;
}) {
  const save = $api.useMutation("put", "/api/company/pay-schedule");
  const [form, setForm] = useState<ScheduleForm>(() => scheduleFormFrom(company));
  const [touched, setTouched] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const errors = visibleErrors(validateScheduleForm(form), new Set(touched ? ["firstPayDate" as const] : []), submitted);
  const saved = company?.setup.pay_schedule === true;
  const period = saved ? firstPeriod(periods, company?.first_pay_date) : null;
  // Saved values on file match the form: nothing new to submit, so offer to continue instead.
  const preview = previewSchedule(form.firstPayDate, form.leadDays);
  const unchanged = saved && form.firstPayDate === company?.first_pay_date && form.leadDays === company?.cutoff_lead_days;

  const set = (next: Partial<ScheduleForm>) => {
    setForm((f) => ({ ...f, ...next }));
    if (save.error) save.reset();
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    if (unchanged) return onContinue();
    setSubmitted(true);
    if (hasErrors(validateScheduleForm(form))) return;
    save.mutate({ body: toScheduleBody(form) }, { onSuccess: onSaved });
  };

  return (
    <StepCard
      step="schedule"
      title="Pay schedule"
      lead="You pay every two weeks. You approve each run before it processes."
    >
      {save.error && (
        <Banner tone="alert" title="We couldn't save your pay schedule">
          {apiErrorMessage(save.error)}
        </Banner>
      )}
      <form noValidate onSubmit={submit} className="flex flex-col gap-6">
        <RadioGroup
          legend="How often you pay"
          name="schedule"
          value="biweekly"
          onChange={() => {}}
          options={[{ value: "biweekly", label: "Every two weeks", hint: "Paid every other Friday. Other schedules are coming later." }]}
        />
        <div className={FIELD_GRID}>
          <DateField
            label="First pay date"
            value={form.firstPayDate}
            onChange={(value) => set({ firstPayDate: value })}
            onBlur={() => setTouched(true)}
            error={errors.firstPayDate}
            hint="A weekday. Your first payday must leave time to approve."
          />
          <Select
            label="Approve payroll by"
            value={String(form.leadDays)}
            onChange={(e) => set({ leadDays: Number(e.target.value) })}
            options={LEAD_DAY_OPTIONS}
            hint="The deadline is 5:00 PM Pacific. You'll see a countdown to it on your home screen."
          />
        </div>

        {(unchanged && period || preview) && (
          <div className="flex flex-col gap-3" aria-live="polite">
            <p className="text-subtitle m-0">Your first pay period</p>
            {unchanged && period ? <dl className="m-0 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm" aria-label="Payroll schedule">
              <div className="flex flex-wrap items-baseline gap-1.5"><dt className="text-ink-muted">Work period</dt><dd className="m-0 text-ink">{scheduleRange(period.start_date, period.end_date)}</dd></div>
              <div className="flex flex-wrap items-baseline gap-1.5"><dt className="text-ink-muted">Approve by</dt><dd className="m-0 text-ink">{scheduleDay(pacificDeadline(period.cutoff_at).day)} · {pacificDeadline(period.cutoff_at).time}</dd></div>
              <div className="flex flex-wrap items-baseline gap-1.5"><dt className="text-ink-muted">Payday</dt><dd className="m-0 text-ink">{scheduleDay(period.pay_date)}</dd></div>
            </dl> : preview && <>
              <dl className="m-0 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm" aria-label="Payroll schedule">
                <div className="flex flex-wrap items-baseline gap-1.5"><dt className="text-ink-muted">Work period</dt><dd className="m-0 text-ink">{scheduleRange(preview.start, preview.end)}</dd></div>
                <div className="flex flex-wrap items-baseline gap-1.5"><dt className="text-ink-muted">Approve by</dt><dd className="m-0 text-ink">{scheduleDay(preview.approvalDay)} · 5:00 PM PT</dd></div>
                <div className="flex flex-wrap items-baseline gap-1.5"><dt className="text-ink-muted">Payday</dt><dd className="m-0 text-ink">{scheduleDay(form.firstPayDate)}</dd></div>
              </dl>
              <p className="text-note m-0">Schedule preview. Save to confirm these dates.</p>
            </>}
          </div>
        )}

        <div className="flex">
          <Button type="submit" variant="primary" disabled={save.isPending}>
            {save.isPending ? "Saving…" : unchanged ? "Continue" : "Save and continue"}
          </Button>
        </div>
      </form>
    </StepCard>
  );
}
