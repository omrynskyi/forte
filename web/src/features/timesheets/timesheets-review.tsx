"use client";
/**
 * Timesheets review (C-07, TIME-2, v2 canvas "Approve timesheets"). A pay period picker (default: the
 * period hourly employees are logging into right now), one row per hourly employee, and Approve /
 * Send back (note required). Data: GET /api/pay-periods, GET /api/timesheets?pay_period_id=,
 * POST /api/timesheets/{id}/approve and /reject. Once the period's run is submitted the sheets are
 * locked and the page is read-only with an explanation.
 */
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useMemo, useState } from "react";

import { Banner, EmptyState, ErrorState, LINK, LoadingState, PageHeader, Select } from "@/components/ui";
import { $api, apiErrorMessage } from "@/lib/api/client";

import { invalidateRunQueries } from "../runs/run-queries";
import {
  defaultPeriod,
  isPeriodLocked,
  lockReason,
  periodOptionLabel,
  periodTitle,
  reviewablePeriods,
  reviewSummary,
  todayPacific,
  type Timesheet,
} from "./helpers";
import { RejectDialog } from "./reject-dialog";
import { TimesheetTable } from "./timesheet-table";

export function TimesheetsReview() {
  const queryClient = useQueryClient();
  const periodsQuery = $api.useQuery("get", "/api/pay-periods");
  const periodsError: unknown = periodsQuery.error;
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<Timesheet | null>(null);

  const today = todayPacific();
  const periods = useMemo(() => reviewablePeriods(periodsQuery.data ?? [], today), [periodsQuery.data, today]);
  const open = useMemo(() => defaultPeriod(periodsQuery.data ?? [], today), [periodsQuery.data, today]);
  const selected = periods.find((p) => p.id === chosenId) ?? open;

  const sheetsQuery = $api.useQuery(
    "get",
    "/api/timesheets",
    { params: { query: { pay_period_id: selected?.id } } },
    { enabled: !!selected },
  );
  const sheetsError: unknown = sheetsQuery.error;
  const sheets = sheetsQuery.data;

  const approve = $api.useMutation("post", "/api/timesheets/{timesheet_id}/approve");
  const reject = $api.useMutation("post", "/api/timesheets/{timesheet_id}/reject");
  const approveError: unknown = approve.error;
  const rejectError: unknown = reject.error;
  const busyId = approve.isPending ? (approve.variables?.params.path.timesheet_id ?? null) : null;

  // The sheet response carries the period with its live run state; fall back to the picker's copy.
  const period = sheets?.[0]?.pay_period ?? selected;
  const locked = isPeriodLocked(period);

  function onApprove(sheet: Timesheet) {
    reject.reset();
    approve.mutate(
      { params: { path: { timesheet_id: sheet.id } }, body: {} },
      { onSettled: () => void invalidateRunQueries(queryClient) },
    );
  }

  function onReject(sheet: Timesheet) {
    approve.reset();
    reject.reset();
    setRejecting(sheet);
  }

  function submitReject(note: string) {
    if (!rejecting) return;
    reject.mutate(
      { params: { path: { timesheet_id: rejecting.id } }, body: { note } },
      {
        onSuccess: () => setRejecting(null),
        onSettled: () => void invalidateRunQueries(queryClient),
      },
    );
  }

  // T4: the count of sheets still waiting is the lead, not a line buried under the picker.
  const summary = sheets && sheets.length > 0 && !locked ? reviewSummary(sheets) : null;
  const header = (
    <PageHeader
      title={selected ? `Hours for ${periodTitle(selected)}` : "Timesheets"}
      lead={
        summary ? (
          <>
            <strong className="font-medium text-ink">{summary}</strong> Approve hours before payroll is submitted. Then they
            lock.
          </>
        ) : (
          "Approve each person's hours before payroll is submitted. Then they lock."
        )
      }
      actions={
        periodsQuery.isPending ? (
          <Select label="Pay period" className="w-80 max-w-full" disabled value="" options={[]} placeholder="Loading periods…" />
        ) : periods.length > 0 && selected ? (
          <Select
            label="Pay period"
            className="w-80 max-w-full"
            value={selected.id}
            onChange={(e) => {
              approve.reset();
              setChosenId(e.target.value);
            }}
            options={periods.map((p) => ({ value: p.id, label: periodOptionLabel(p, open?.id) }))}
          />
        ) : undefined
      }
    />
  );

  let body;
  if (periodsQuery.isPending) {
    body = <LoadingState layout="table" label="Loading pay periods" />;
  } else if (periodsError) {
    body = <ErrorState error={periodsError} title="We couldn't load pay periods" onRetry={() => void periodsQuery.refetch()} />;
  } else if (!selected) {
    body = (
      <EmptyState title="No pay period has started yet">
        Hours show up here once the first pay period begins. Check your pay schedule in company setup.
      </EmptyState>
    );
  } else if (sheetsQuery.isPending) {
    body = <LoadingState layout="table" label="Loading timesheets" />;
  } else if (sheetsError || !sheets || !period) {
    body = <ErrorState error={sheetsError} title="We couldn't load timesheets" onRetry={() => void sheetsQuery.refetch()} />;
  } else if (sheets.length === 0) {
    body = (
      <EmptyState title="No hourly employees in this period">
        Only employees paid by the hour log hours. Salaried employees don&apos;t, and they&apos;re paid the same each period.{" "}
        <Link href="/employees" className={LINK}>
          Go to employees
        </Link>
      </EmptyState>
    );
  } else {
    const reason = lockReason(period);
    body = (
      <section className="flex flex-col gap-4">
        {locked && reason && (
          <Banner tone="warning" title="These hours are locked">
            <p className="m-0">{reason}</p>
            {period.regular_run_id && (
              <p className="m-0 mt-2">
                <Link
                  href={`/payroll/runs/${period.regular_run_id}`}
                  className={LINK}
                >
                  Open the payroll run
                </Link>
              </p>
            )}
          </Banner>
        )}
        {approveError != null && (
          <Banner tone="alert" title="We couldn't approve those hours">
            {apiErrorMessage(approveError)}
          </Banner>
        )}
        <TimesheetTable
          period={period}
          sheets={sheets}
          locked={locked}
          busyId={busyId}
          onApprove={onApprove}
          onReject={onReject}
        />
        <p className="m-0 text-note">Salaried employees don&apos;t log hours. Every approval is written to the audit log.</p>
      </section>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      {header}
      {body}
      {rejecting && (
        <RejectDialog
          key={rejecting.id}
          employeeName={rejecting.employee_name}
          busy={reject.isPending}
          error={rejectError}
          onSubmit={submitReject}
          onCancel={() => {
            reject.reset();
            setRejecting(null);
          }}
        />
      )}
    </div>
  );
}
