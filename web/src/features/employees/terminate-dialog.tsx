"use client";

// C-06 (TERM-1): end employment. The dialog collects last day, how it ended and a reason; the server
// creates the final paycheck run (A-08) and returns the California due date, which we show with a link
// to that run. Money is never touched here. D18: the due date is display only.
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";

import { Banner, Button, ConfirmDialog, DateField, LINK, RadioGroup, TextField } from "@/components/ui";
import { $api } from "@/lib/api/client";
import type { Schemas } from "@/lib/api/client";

import { scheduleDay } from "../schedule/dates";

import {
  finalPayDue,
  formatDate,
  formatLongDate,
  REASON_MAX,
  SEPARATION_OPTIONS,
  terminateError,
  toTerminateBody,
  todayIso,
  validateTerminate,
} from "./record-helpers";
import type { SeparationType, TerminateErrors, TerminateForm } from "./record-helpers";

type Employee = Schemas["EmployeeOut"];
type Result = Schemas["TerminateOut"];

function emptyForm(): TerminateForm {
  return { endDate: todayIso(), separation: "involuntary", reason: "" };
}

export function TerminateSection({ employee, own }: { employee: Employee; own: boolean }) {
  const queryClient = useQueryClient();
  const terminate = $api.useMutation("post", "/api/employees/{employee_id}/terminate");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<TerminateForm>(emptyForm);
  const [errors, setErrors] = useState<TerminateErrors>({});
  const [result, setResult] = useState<Result | null>(null);

  const former = employee.status === "terminated";
  const due = form.endDate ? finalPayDue(form.endDate, form.separation) : null;

  const set = <K extends keyof TerminateForm>(key: K, value: TerminateForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
    terminate.reset();
  };

  const close = () => {
    if (terminate.isPending) return;
    setOpen(false);
    terminate.reset();
    setErrors({});
  };

  const submit = () => {
    if (terminate.isPending) return;
    const found = validateTerminate(form, employee.hire_date);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    terminate.mutate(
      { params: { path: { employee_id: employee.id } }, body: toTerminateBody(form) },
      {
        onSuccess: (data) => {
          setResult(data);
          setOpen(false);
          void queryClient.invalidateQueries({
            queryKey: $api.queryOptions("get", "/api/employees/{employee_id}", {
              params: { path: { employee_id: employee.id } },
            }).queryKey,
          });
          void queryClient.invalidateQueries({ queryKey: $api.queryOptions("get", "/api/employees", {}).queryKey });
        },
      },
    );
  };

  return (
    <section aria-labelledby="end-heading" className="flex flex-col gap-2 border-t border-line pt-6">
      <h2 id="end-heading" className="text-subtitle m-0">
        End employment
      </h2>
      {result ? (
        <Banner tone="info" title={`Employment ended. Final pay is due ${formatLongDate(result.final_pay_due_date)}.`}>
          {employee.end_date && <dl className="m-0 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm" aria-label="Final pay dates"><div className="flex flex-wrap items-baseline gap-1.5"><dt className="text-ink-muted">Last day</dt><dd className="m-0 text-ink">{scheduleDay(employee.end_date)}</dd></div><div className="flex flex-wrap items-baseline gap-1.5"><dt className="text-ink-muted">Final paycheck due</dt><dd className="m-0 text-ink">{scheduleDay(result.final_pay_due_date)}</dd></div></dl>}
          <p className="m-0">{result.due_date_rule}</p>
          <p className="m-0 mt-2">
            The final paycheck is waiting as a draft.{" "}
            <Link href={`/payroll/runs/${result.final_run_id}`} className={LINK}>
              Open the final paycheck
            </Link>
          </p>
        </Banner>
      ) : former ? (
        <p className="m-0 text-sm text-ink-soft">
          Employment ended{employee.end_date ? ` on ${formatDate(employee.end_date)}` : ""}. {employee.first_name} keeps read-only
          access to their paystubs and W-2.
        </p>
      ) : own ? (
        <p className="m-0 text-sm text-ink-soft">You can&apos;t end your own employment. Ask another manager or an Admin.</p>
      ) : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <p className="m-0 flex-[1_1_20rem] text-sm text-ink-soft">
            Forté prepares a final paycheck for you to approve. {employee.first_name} keeps read-only access to their paystubs.
          </p>
          <Button
            variant="quiet"
            onClick={() => {
              setForm(emptyForm());
              setOpen(true);
            }}
          >
            End employment…
          </Button>
        </div>
      )}

      <ConfirmDialog
        open={open}
        title={`End ${employee.first_name}'s employment`}
        confirmLabel={terminate.isPending ? "Ending…" : "End employment"}
        busy={terminate.isPending}
        footnote="This can't be undone from here."
        onConfirm={submit}
        onCancel={close}
      >
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          className="flex flex-col gap-5"
        >
          {terminate.error && (
            <Banner tone="alert" title="We couldn't end employment">
              {terminateError(terminate.error)}
            </Banner>
          )}
          <DateField
            label="Last day worked"
            value={form.endDate}
            onChange={(value) => set("endDate", value)}
            error={errors.endDate}
            min={employee.hire_date}
          />
          <RadioGroup
            legend="How did it end?"
            name="separation"
            value={form.separation}
            onChange={(value) => set("separation", value as SeparationType)}
            options={SEPARATION_OPTIONS}
          />
          <TextField
            label="Reason (optional)"
            value={form.reason}
            onChange={(e) => set("reason", e.target.value)}
            error={errors.reason}
            maxLength={REASON_MAX}
            autoComplete="off"
            hint="Kept in the audit log."
          />
          {due && (
            <div className="flex flex-col gap-2">
              <dl className="m-0 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm" aria-label="Final pay dates"><div className="flex flex-wrap items-baseline gap-1.5"><dt className="text-ink-muted">Last day</dt><dd className="m-0 text-ink">{scheduleDay(form.endDate)}</dd></div><div className="flex flex-wrap items-baseline gap-1.5"><dt className="text-ink-muted">Final paycheck due</dt><dd className="m-0 text-ink">{scheduleDay(due.dueDate)}</dd></div></dl>
              <span className="text-sm text-ink-soft">
                {due.rule} <span className="text-note">(Labor Code §§201–202)</span>
              </span>
            </div>
          )}
          <p className="text-note m-0">This stops regular pay after the last day and creates a draft final paycheck.</p>
        </form>
      </ConfirmDialog>
    </section>
  );
}
