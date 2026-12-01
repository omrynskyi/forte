"use client";

// Task C-09: approval (docs/design/screens/Admin-Approve.dc.html): totals, "what leaves your bank
// account", countdown, Approve / Cancel. After approve, poll GET /api/runs/{run_id} every 1s while
// state is "approved" or "processing" and show it flip to "paid" (~5s, D8). "failed" -> Retry.
//
// How it fits together:
// - Which buttons show comes only from `allowed_actions`. When "approve" is missing on a submitted
//   run we say why (you submitted it / the deadline passed) instead of leaving a blank space.
// - The panel owns a copy of the run query (same key as the page, so they share one cache entry) and
//   gives it `refetchInterval: 1000` while the run is approved or processing. The webhook is the only
//   thing that sets paid / failed (D8); the screen just keeps asking until it does.
// - When the run settles we refresh the runs list, pay periods and dashboard (invalidateRunQueries).
// - Retry reuses the run's idempotency key on the server, so a retry can never pay anyone twice.
import { LoadingState } from "@/components/ui";
import { Countdown } from "@/components/countdown";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { Banner, Button, Card, ConfirmDialog, Money, Row, Rows } from "@/components/ui";
import { $api, type Schemas } from "@/lib/api/client";
import { useMe } from "@/lib/session";

import {
  approveBlocks,
  approveBlockText,
  approveErrorMessage,
  bankBreakdown,
  justSettled,
  pollInterval,
  processingSteps,
  type ProcessingStep,
} from "./approve-panel-helpers";
import { CostRows } from "./cost-rows";
import { formatCutoff, formatDate, people } from "./run-format";
import { invalidateRunQueries } from "./run-queries";

type Run = Schemas["RunDetail"];

export function ApprovePanel({ run }: { run: Run }) {
  const queryClient = useQueryClient();
  const runQuery = $api.useQuery(
    "get",
    "/api/runs/{run_id}",
    { params: { path: { run_id: run.id } } },
    { refetchInterval: (query) => pollInterval(query.state.data?.state) },
  );
  const live: Run = runQuery.data ?? run;

  const [openedPaid] = useState(live.state === "paid");
  const [celebrateHandoff, setCelebrateHandoff] = useState(false);

  // Refresh the lists and the dashboard the moment payment settles.
  const previousState = useRef(live.state);
  useEffect(() => {
    if (justSettled(previousState.current, live.state)) void invalidateRunQueries(queryClient);
    previousState.current = live.state;
  }, [live.state, queryClient]);

  const showRunNow = (next: Run) => {
    setCelebrateHandoff(next.state === "processing");
    queryClient.setQueryData(
      $api.queryOptions("get", "/api/runs/{run_id}", { params: { path: { run_id: next.id } } }).queryKey,
      next,
    );
  };

  switch (live.state) {
    case "submitted":
      return <Review run={live} onChanged={showRunNow} />;
    case "approved":
    case "processing":
      return <Processing run={live} celebrate={celebrateHandoff} lostContact={runQuery.isError} onChanged={showRunNow} />;
    case "paid":
      return <Paid run={live} animate={!openedPaid} />;
    case "failed":
      return <Failed run={live} onChanged={showRunNow} />;
    default:
      return null; // draft and cancelled have nothing to approve
  }
}

// ---------------------------------------------------------------------------------------------
// Submitted: review, then Approve or Cancel

function Review({ run, onChanged }: { run: Run; onChanged: (run: Run) => void }) {
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  const approve = $api.useMutation("post", "/api/runs/{run_id}/approve");
  const back = $api.useMutation("post", "/api/runs/{run_id}/return-to-draft");
  const cancel = $api.useMutation("post", "/api/runs/{run_id}/cancel");
  const [error, setError] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);

  const path = { params: { path: { run_id: run.id } } };
  const canApprove = run.allowed_actions.includes("approve");
  const canSendBack = run.allowed_actions.includes("return_to_draft");
  const canCancel = run.allowed_actions.includes("cancel");
  const blocks = approveBlocks(run, me ? { display_name: me.display_name, email: me.email } : undefined);
  const busy = approve.isPending || back.isPending || cancel.isPending;
  const bank = bankBreakdown(run.totals, run.items);
  const main = bank.rows.filter((r) => !r.detail);
  const detail = bank.rows.filter((r) => r.detail);

  const refresh = () => void invalidateRunQueries(queryClient);

  return (
    <section aria-label="Approve payroll" className="flex flex-col gap-6">
      {!blocks.includes("past_cutoff") && <ServerCountdown run={run} />}

      {blocks.map((b) => {
        const text = approveBlockText(b, run);
        return (
          <Banner key={b} tone={b === "past_cutoff" ? "alert" : "warning"} title={text.title}>
            {text.body}
          </Banner>
        );
      })}

      <Card className="gap-5">
        <h2 className="text-subtitle m-0">What leaves your bank account</h2>
        <Rows>
          {main.map((r) => (
            <Row key={r.key} label={r.label}>
              <Money cents={r.cents} />
            </Row>
          ))}
          <Row label="Total" total>
            <Money cents={bank.totalCents} />
          </Row>
        </Rows>
        {detail.length > 0 && (
          <details className="group">
            <summary className="flex min-h-8 cursor-pointer items-center text-sm font-medium text-ink">Employer tax breakdown</summary>
            <Rows className="mt-1">
              {detail.map((r) => (
                <Row key={r.key} label={r.label}>
                  <Money cents={r.cents} />
                </Row>
              ))}
            </Rows>
          </details>
        )}

        {error && (
          <Banner tone="alert" title="That didn't work">
            {error}
          </Banner>
        )}
        <div className="flex flex-col gap-2.5">
          {canApprove && (
            <Button loading={approve.isPending}
              variant="primary"
              block
              disabled={busy}
              onClick={() => {
                setError(null);
                approve.mutate(
                  { ...path, body: {} },
                  {
                    onSuccess: onChanged,
                    onError: (e: unknown) => setError(approveErrorMessage(e)),
                    onSettled: refresh,
                  },
                );
              }}
            >
              Approve payroll
            </Button>
          )}
          {canSendBack && (
            <Button loading={back.isPending}
              block
              disabled={busy}
              onClick={() => {
                setError(null);
                back.mutate(
                  { ...path, body: {} },
                  { onSuccess: onChanged, onError: (e: unknown) => setError(approveErrorMessage(e)), onSettled: refresh },
                );
              }}
            >
              Send back for changes
            </Button>
          )}
        </div>
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <p className="text-note m-0 flex-[1_1_12rem]">
            {canApprove ? "Approving sends the money right away. " : ""}Approved runs lock. A mistake is fixed with a correction.
          </p>
          {canCancel && (
            <Button variant="quiet" size="sm" disabled={busy} onClick={() => setConfirmCancel(true)}>
              Cancel payroll
            </Button>
          )}
        </div>
      </Card>

      <ConfirmDialog
        open={confirmCancel}
        title="Cancel this payroll?"
        confirmLabel="Cancel payroll"
        cancelLabel="Keep it"
        busy={cancel.isPending}
        onCancel={() => setConfirmCancel(false)}
        onConfirm={() => {
          setError(null);
          cancel.mutate(
            { ...path, body: {} },
            {
              onSuccess: onChanged,
              onError: (e: unknown) => setError(approveErrorMessage(e)),
              onSettled: () => {
                setConfirmCancel(false);
                refresh();
              },
            },
          );
        }}
      >
        Nobody gets paid from it, and its hours unlock so they can be fixed.{" "}
        {run.period_start
          ? "You can start a new payroll for the same pay period afterwards."
          : `The ${formatDate(run.pay_date)} payment won't happen.`}
      </ConfirmDialog>
    </section>
  );
}

/** Deadline urgency stays beside the action; use the server clock rather than laptop time. */
function ServerCountdown({ run }: { run: Run }) {
  const clock = $api.useQuery("get", "/api/dashboard", {}, { enabled: Boolean(run.cutoff_at), staleTime: 0, refetchOnMount: "always" });
  if (!run.cutoff_at || run.run_type !== "regular") return null;
  if (!clock.data) return clock.isError ? null : <LoadingState layout="card" label="Loading cutoff" />;
  return <Countdown key={clock.data.server_time} cutoffAt={run.cutoff_at} serverTime={clock.data.server_time}>Approve by {formatCutoff(run.cutoff_at)}.</Countdown>;
}

// ---------------------------------------------------------------------------------------------
// Approved / processing: the live 1 s poll

function Processing({
  run,
  celebrate,
  lostContact,
  onChanged,
}: {
  run: Run;
  celebrate: boolean;
  lostContact: boolean;
  onChanged: (run: Run) => void;
}) {
  const queryClient = useQueryClient();
  const approve = $api.useMutation("post", "/api/runs/{run_id}/approve");
  const [error, setError] = useState<string | null>(null);
  const steps = processingSteps(run.state);
  // Approve starts the payout in the same request, so "approved" only lingers when the payments
  // provider was down. Sending again is the same call (the API re-sends on an approved run).
  const waitingOnProvider = run.state === "approved";

  return (
    <section aria-label="Payment progress" className="flex flex-col gap-6">
      <div className="flex flex-col gap-5 rounded-lg border border-line bg-card p-6">
        {waitingOnProvider ? (
          <h2 className="text-subtitle m-0">Waiting for the payments provider</h2>
        ) : (
          <div className="flex flex-col items-center gap-3 rounded-md bg-ink px-5 py-7 text-center text-on-ink">
            <svg aria-hidden="true" viewBox="0 0 80 80" width="80" height="80"
              className={celebrate ? "payroll-confirmation-mark" : undefined}>
              <circle cx="40" cy="40" r="24" fill="currentColor" />
              <path className="payroll-check stroke-ink" d="m29 40 7 7 15-16" pathLength="1"
                fill="none" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
              {celebrate && (
                <g className="payroll-rays" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="M40 3v6 M40 71v6 M3 40h6 M71 40h6 M14 14l4 4 M62 62l4 4 M14 66l4-4 M62 18l4-4" />
                </g>
              )}
            </svg>
            <h2 className="text-heading m-0">Payroll approved</h2>
            <p className="m-0 text-sm">Your work is done. The bank is processing the payment for {people(run.employee_count)}.</p>
          </div>
        )}
        <StepList steps={steps} />
        <p className="sr-only" role="status" aria-live="polite">
          {run.state === "processing" ? "Payroll approved. The bank is processing the payment." : "Approved. Waiting to send the payment."}
        </p>
        {lostContact && (
          <p className="text-note m-0">We lost touch for a moment. Still checking, nothing was changed.</p>
        )}
        {error && (
          <Banner tone="alert" title="That didn't work">
            {error}
          </Banner>
        )}
        {waitingOnProvider && (
          <div>
            <Button
              block
              loading={approve.isPending}
              onClick={() => {
                setError(null);
                approve.mutate(
                  { params: { path: { run_id: run.id } }, body: {} },
                  {
                    onSuccess: onChanged,
                    onError: (e: unknown) => setError(approveErrorMessage(e)),
                    onSettled: () => void invalidateRunQueries(queryClient),
                  },
                );
              }}
            >
              Send the payment again
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}

function StepList({ steps }: { steps: ProcessingStep[] }) {
  return (
    <ol aria-label="Payment steps" className="m-0 flex list-none flex-col gap-3 p-0">
      {steps.map((s) => (
        <li key={s.key} aria-current={s.status === "current" ? "step" : undefined} className="flex items-center gap-3 text-base">
          <StepMark status={s.status} />
          <span className={s.status === "todo" ? "text-ink-muted" : "text-ink"}>
            <span className="sr-only">{s.status === "done" ? "Done: " : s.status === "current" ? "In progress: " : "Next: "}</span>
            {s.label}
          </span>
        </li>
      ))}
    </ol>
  );
}

function StepMark({ status }: { status: ProcessingStep["status"] }) {
  if (status === "done") {
    return (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
        <path d="M5 12l5 5 9-10" />
      </svg>
    );
  }
  return (
    <span
      aria-hidden
      className={
        status === "current"
          ? "size-5 shrink-0 motion-safe:animate-pulse rounded-full border-2 border-ink bg-ink"
          : "size-5 shrink-0 rounded-full border-2 border-line-strong"
      }
    />
  );
}

// ---------------------------------------------------------------------------------------------
// Paid and failed

function Paid({ run, animate }: { run: Run; animate: boolean }) {
  return (
    <section aria-label="Payment result" className="rounded-lg border border-line bg-card p-6 sm:p-8">
      <div className="flex items-center gap-4">
        <svg
          aria-hidden="true" viewBox="0 0 56 56" width="56" height="56"
          className={animate ? "shrink-0 payroll-confirmation-mark" : "shrink-0"}
        >
          <circle cx="28" cy="28" r="27" className="fill-ink" />
          <path d="m16 28 8 8 16-17" pathLength="1" fill="none" className="payroll-check stroke-on-ink"
            strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <div>
          <h2 className="text-heading m-0" role="status">Payroll is paid</h2>
          {run.paid_at && <p className="text-note m-0">{formatCutoff(run.paid_at)}</p>}
        </div>
      </div>
      <div className="my-5 border-y border-line py-5">
        <p className="text-title m-0"><Money cents={run.totals.net_cents} /></p>
        <p className="m-0 mt-1 text-ink-soft">Take-home pay sent to {people(run.employee_count)}.</p>
      </div>
      <CostRows totals={run.totals} settled />
      <p className="mt-5 mb-0">Paystubs are ready.</p>
      <p className="text-note m-0 mt-1">This run is locked. Use a correction run to fix a mistake.</p>
    </section>
  );
}

function Failed({ run, onChanged }: { run: Run; onChanged: (run: Run) => void }) {
  const queryClient = useQueryClient();
  const retry = $api.useMutation("post", "/api/runs/{run_id}/retry");
  const [error, setError] = useState<string | null>(null);
  const canRetry = run.allowed_actions.includes("retry");

  let action: ReactNode = null;
  if (canRetry) {
    action = (
      <Button
        variant="primary"
        block
        loading={retry.isPending}
        onClick={() => {
          setError(null);
          retry.mutate(
            { params: { path: { run_id: run.id } }, body: {} },
            {
              onSuccess: onChanged, // the run is "processing" again, so the 1 s poll resumes
              onError: (e: unknown) => setError(approveErrorMessage(e)),
              onSettled: () => void invalidateRunQueries(queryClient),
            },
          );
        }}
      >
        Retry payment
      </Button>
    );
  }

  return (
    <section aria-label="Payment result" className="flex flex-col gap-4 rounded-lg border border-alert bg-card p-6">
      <h2 className="text-subtitle m-0 text-alert">The payment didn&apos;t go through</h2>
      <p className="m-0 text-sm text-ink-soft">
        Retrying sends the same payment request again, so no one can be paid twice.
        {canRetry ? "" : " An Admin can retry it."}
      </p>
      {error && (
        <Banner tone="alert" title="That didn't work">
          {error}
        </Banner>
      )}
      {action && <div>{action}</div>}
    </section>
  );
}
