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
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { Countdown } from "@/components/countdown";
import { Banner, Button, Card, ConfirmDialog, Money } from "@/components/ui";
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

  // Refresh the lists and the dashboard the moment payment settles.
  const previousState = useRef(live.state);
  useEffect(() => {
    if (justSettled(previousState.current, live.state)) void invalidateRunQueries(queryClient);
    previousState.current = live.state;
  }, [live.state, queryClient]);

  const showRunNow = (next: Run) =>
    queryClient.setQueryData(
      $api.queryOptions("get", "/api/runs/{run_id}", { params: { path: { run_id: next.id } } }).queryKey,
      next,
    );

  switch (live.state) {
    case "submitted":
      return <Review run={live} onChanged={showRunNow} />;
    case "approved":
    case "processing":
      return <Processing run={live} lostContact={runQuery.isError} onChanged={showRunNow} />;
    case "paid":
      return <Paid run={live} />;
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
  const cancel = $api.useMutation("post", "/api/runs/{run_id}/cancel");
  const [error, setError] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);

  const path = { params: { path: { run_id: run.id } } };
  const canApprove = run.allowed_actions.includes("approve");
  const canCancel = run.allowed_actions.includes("cancel");
  const blocks = approveBlocks(run, me ? { display_name: me.display_name, email: me.email } : undefined);
  const busy = approve.isPending || cancel.isPending;
  const bank = bankBreakdown(run.totals, run.items);

  const refresh = () => void invalidateRunQueries(queryClient);

  return (
    <section aria-label="Approve payroll" className="flex flex-col gap-12">
      {/* Past the cutoff the countdown only repeats the "deadline has passed" notice below. */}
      {!blocks.includes("past_cutoff") && <ServerCountdown run={run} />}

      {blocks.map((b) => {
        const text = approveBlockText(b, run);
        return (
          <Banner key={b} tone={b === "past_cutoff" ? "alert" : "warning"} title={text.title}>
            {text.body}
          </Banner>
        );
      })}

      <div className="grid items-start gap-12 [grid-template-columns:repeat(auto-fit,minmax(min(360px,100%),1fr))]">
        <div className="flex flex-col">
          <h2 className="text-heading m-0 mb-3">What leaves your bank account</h2>
          <dl className="m-0 flex flex-col">
            {bank.rows.map((r) => (
              <BankLine key={r.key} label={r.label} cents={r.cents} />
            ))}
            <div className="mt-1 flex items-baseline justify-between gap-4 border-t-2 border-ink pt-4">
              <dt className="text-total font-semibold">Total</dt>
              <dd className="text-total m-0">
                <Money cents={bank.totalCents} />
              </dd>
            </div>
          </dl>
          <p className="text-note mt-3 mb-0">
            Forté sends these amounts as soon as you approve. This is a sandbox, so no real money moves.
          </p>
        </div>
        <Card tone="muted" eyebrow="Before you approve" title="Approved runs lock">
          <p className="m-0">
            An approved run locks. Nobody can edit it, not even you. Approving also sends the payment right away.
          </p>
          <p className="m-0">
            If something turns out to be wrong, a correction run fixes it, so your records stay exact.
          </p>
        </Card>
      </div>

      <div className="flex flex-col gap-4 border-t-2 border-ink pt-8">
        {error && (
          <Banner tone="alert" title="That didn't work">
            {error}
          </Banner>
        )}
        <div className="flex flex-wrap items-center gap-4">
          {canApprove && (
            <Button
              variant="primary"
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
              {approve.isPending ? "Approving…" : "Approve payroll"}
            </Button>
          )}
          {canCancel && (
            <Button variant="secondary" disabled={busy} onClick={() => setConfirmCancel(true)}>
              Cancel this run
            </Button>
          )}
          {canApprove && <span className="text-note">Approving sends the payment right away.</span>}
        </div>
      </div>

      <ConfirmDialog
        open={confirmCancel}
        title="Cancel this payroll run?"
        confirmLabel={cancel.isPending ? "Cancelling…" : "Cancel run"}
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
        Nobody gets paid from this run, and its hours unlock so they can be fixed.{" "}
        {run.period_start
          ? "You can create a new run for the same pay period afterwards."
          : `The ${formatDate(run.pay_date)} payment won't happen.`}
      </ConfirmDialog>
    </section>
  );
}

function BankLine({ label, cents }: { label: string; cents: number }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-line py-3 text-base">
      <dt>{label}</dt>
      <dd className="m-0">
        <Money cents={cents} />
      </dd>
    </div>
  );
}

/**
 * <Countdown> measures the clock offset once, on mount, from `serverTime`. So it must be given a
 * fresh server time (the dashboard's), never a cached one: wait for the first completed fetch, then
 * keep that value so a later refetch doesn't remount the ticking clock.
 */
function ServerCountdown({ run, approved }: { run: Run; approved?: boolean }) {
  const clock = $api.useQuery("get", "/api/dashboard", {}, { enabled: Boolean(run.cutoff_at), staleTime: 0, refetchOnMount: "always" });
  const [serverTime, setServerTime] = useState<string | null>(null);
  if (serverTime === null && clock.data && !clock.isFetching) setServerTime(clock.data.server_time);

  if (!run.cutoff_at || run.run_type !== "regular" || serverTime === null) return null;
  return <Countdown cutoffAt={run.cutoff_at} serverTime={serverTime} approved={approved} />;
}

// ---------------------------------------------------------------------------------------------
// Approved / processing: the live 1 s poll

function Processing({
  run,
  lostContact,
  onChanged,
}: {
  run: Run;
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
    <section aria-label="Payment progress" className="flex flex-col gap-8">
      <ServerCountdown run={run} approved />
      <div className="flex flex-col gap-6 rounded-md bg-paper-alt p-6">
        <div className="flex flex-col gap-1">
          <p className="eyebrow">{run.state === "approved" ? "Approved" : "Processing"}</p>
          <h2 className="text-heading m-0">
            {waitingOnProvider ? "Waiting for the payments provider" : "Your payment is on its way"}
          </h2>
          <p className="text-note m-0">
            This page updates by itself. It usually takes about five seconds in the sandbox.
          </p>
        </div>
        <StepList steps={steps} />
        <p className="sr-only" role="status" aria-live="polite">
          {run.state === "processing" ? "Payment is processing." : "Approved. Waiting to send the payment."}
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
              disabled={approve.isPending}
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
              {approve.isPending ? "Sending…" : "Send the payment again"}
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
          ? "size-5 shrink-0 animate-pulse rounded-full border-2 border-ink bg-ink"
          : "size-5 shrink-0 rounded-full border-2 border-line"
      }
    />
  );
}

// ---------------------------------------------------------------------------------------------
// Paid and failed

function Paid({ run }: { run: Run }) {
  return (
    <section aria-label="Payment result" className="flex flex-col gap-3 rounded-md bg-paper-alt p-6">
      <p className="eyebrow">Paid</p>
      <h2 className="text-heading m-0" role="status">
        Payroll is paid
      </h2>
      <StepList steps={processingSteps("paid")} />
      <p className="text-base text-ink-soft m-0">
        <Money cents={run.totals.net_cents} /> went to {people(run.employee_count)}
        {run.paid_at ? ` on ${formatCutoff(run.paid_at)}` : ""}. Their paystubs are ready. The run is locked, and mistakes
        are fixed with a correction run.
      </p>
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
        disabled={retry.isPending}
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
        {retry.isPending ? "Retrying…" : "Retry payment"}
      </Button>
    );
  }

  return (
    <section aria-label="Payment result" className="flex flex-col gap-4 rounded-md border-2 border-alert bg-card p-6">
      <p className="eyebrow text-alert">Payment failed</p>
      <h2 className="text-heading m-0">The payment didn&apos;t go through</h2>
      <p className="text-base text-ink-soft m-0">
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
