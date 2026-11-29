"use client";

// Task C-08: run preview + submit (docs/design/screens/Mgr-Run.dc.html).
// Read the id with useParams<{ runId: string }>(). Fetch GET /api/runs/{run_id} and render buttons
// from `allowed_actions` only (never hard-code who can do what). Render <ApprovePanel run={run} />
// when the caller is an Admin and run.state !== "draft".
//
// Recalculate is the one exception: it isn't a state transition, so it never appears in
// `allowed_actions`; canRecalculate() mirrors the API's own rule (draft + regular). Every mutation
// refetches the run, the runs list, pay periods, dashboard and timesheets (invalidateRunQueries),
// success or failure, so a stale page corrects itself after an "illegal_transition".
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import type { ReactNode } from "react";

import {
  Banner,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingState,
  Money,
  RunStateTracker,
} from "@/components/ui";
import { $api, type Schemas } from "@/lib/api/client";
import { useMe } from "@/lib/session";

import { ApprovePanel } from "./approve-panel";
import { ItemsTable } from "./items-table";
import {
  canRecalculate,
  formatCutoff,
  formatDate,
  formatLongDate,
  formatMonthDay,
  formatPeriod,
  RUN_TYPE_LABEL,
  runButtons,
  runErrorMessage,
  submitChecks,
  type RunButton,
} from "./run-format";
import { invalidateRunQueries } from "./run-queries";

type Run = Schemas["RunDetail"];

export function RunPage() {
  const { runId } = useParams<{ runId: string }>();
  const query = $api.useQuery("get", "/api/runs/{run_id}", { params: { path: { run_id: runId } } });
  const { data: me } = useMe();
  const error: unknown = query.error;

  if (query.isPending) return <LoadingState label="Loading payroll run" />;
  if (error || !query.data) {
    return (
      <div className="mx-auto flex max-w-2xl flex-col gap-4">
        <ErrorState error={{ detail: { message: runErrorMessage(error) } }} onRetry={() => void query.refetch()} />
        <BackLink />
      </div>
    );
  }

  const run = query.data;
  const isAdmin = me?.membership?.role === "admin";
  return <RunView run={run} showApprovePanel={isAdmin && run.state !== "draft"} />;
}

function BackLink() {
  return (
    <Link href="/payroll" className="text-base underline underline-offset-3 hover:decoration-2">
      Back to payroll runs
    </Link>
  );
}

function leadFor(run: Run): string {
  switch (run.state) {
    case "draft":
      return "Check the preview, then submit it for approval. Whoever submits a run can't approve it.";
    case "submitted":
      return "Hours are locked. An Admin who didn't submit it reviews and approves it.";
    case "approved":
    case "processing":
      return "Approved. The money is on its way, and the run is locked.";
    case "paid":
      return "Paid. Mistakes are fixed with a correction run.";
    case "failed":
      return "The payment didn't go through. An Admin can retry it.";
    case "cancelled":
      return "This run was cancelled. Nothing was paid.";
  }
}

function RunView({ run, showApprovePanel }: { run: Run; showApprovePanel: boolean }) {
  const period = formatPeriod(run.period_start, run.period_end);
  const history = [
    run.created_by_name && `Created by ${run.created_by_name}`,
    run.submitted_by_name && `submitted by ${run.submitted_by_name}`,
    run.approved_by_name && `approved by ${run.approved_by_name}`,
  ].filter(Boolean);

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-12">
      <header className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <p className="eyebrow">
            <Link href="/payroll" className="hover:underline">
              Payroll runs
            </Link>
          </p>
          <h1 className="text-title m-0">Payroll for {formatMonthDay(run.pay_date)}</h1>
          <p className="text-lead m-0">{leadFor(run)}</p>
        </div>
        <RunStateTracker state={run.state} />
      </header>

      <section
        aria-label="Run details"
        className="flex flex-wrap gap-x-16 gap-y-8 border-t-2 border-b border-t-ink border-b-line py-6"
      >
        <KV label="Pay period">{period ?? "Off-cycle (no pay period)"}</KV>
        <KV label="Pay date">{formatLongDate(run.pay_date)}</KV>
        <KV label="Run type">{RUN_TYPE_LABEL[run.run_type]}</KV>
        {run.cutoff_at && (run.state === "draft" || run.state === "submitted") && (
          <KV label="Approve by">{formatCutoff(run.cutoff_at)}</KV>
        )}
        {history.length > 0 && <p className="text-note m-0 w-full">{history.join(", ")}.</p>}
      </section>

      {run.at_risk && (
        <Banner tone="alert" title="At risk of a late paycheck">
          The approval deadline for this pay period has passed and the run isn&apos;t approved yet.
        </Banner>
      )}
      {run.state === "failed" && (
        <Banner tone="alert" title="The payment didn't go through">
          {run.failure_reason ?? "The payments provider rejected the payout."}
        </Banner>
      )}

      {run.state === "draft" && <Checks run={run} />}

      {showApprovePanel && <ApprovePanel run={run} />}

      <section className="flex flex-col gap-4">
        <h2 className="text-heading m-0">{run.state === "draft" ? "Preview" : "Pay in this run"}</h2>
        {run.items.length === 0 ? (
          <EmptyState title="Nobody is in this run yet">
            People appear here once they finish onboarding and, if hourly, have approved hours.
            {run.state === "draft" && " Then recalculate."}
          </EmptyState>
        ) : (
          <ItemsTable items={run.items} fixMistakeLinks={run.state === "paid"} />
        )}
      </section>

      <CompanyCost totals={run.totals} />

      {run.state === "draft" && <WhatHappens />}

      <Actions run={run} approvePanelOwnsCancel={showApprovePanel} />
    </div>
  );
}

function KV({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs uppercase leading-4 tracking-[0.12em] text-ink-muted">{label}</span>
      <span className="text-base">{children}</span>
    </div>
  );
}

function Checks({ run }: { run: Run }) {
  const checks = submitChecks(run);
  return (
    <section aria-labelledby="checks" className="flex flex-col">
      <h2 id="checks" className="text-heading m-0 mb-1">
        Before you submit
      </h2>
      <ul className="m-0 list-none border-t border-line p-0">
        {checks.map((c, i) => (
          <li key={i} className="flex items-start gap-3 border-b border-line py-3.5 text-base">
            {c.ok ? <CheckIcon /> : <AttentionIcon />}
            <span>
              <span className="sr-only">{c.ok ? "Done: " : "Needs attention: "}</span>
              {c.text}
              {!c.ok && i === 0 && run.timesheets_unapproved > 0 && (
                <>
                  {" "}
                  <Link href="/timesheets" className="underline underline-offset-3">
                    Go to Timesheets
                  </Link>
                </>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function CheckIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="mt-0.5 shrink-0">
      <path d="M5 12l5 5 9-10" />
    </svg>
  );
}

function AttentionIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="mt-0.5 shrink-0">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v5" />
      <path d="M12 16.5v.01" />
    </svg>
  );
}

function CompanyCost({ totals }: { totals: Run["totals"] }) {
  return (
    <section aria-labelledby="company-cost" className="flex flex-col gap-4">
      <h2 id="company-cost" className="text-heading m-0">
        Company cost
      </h2>
      <dl className="m-0 flex max-w-xl flex-col">
        <CostRow label="Gross pay" cents={totals.gross_cents} />
        <CostRow
          label="Employer taxes"
          hint="Social Security, Medicare, FUTA, CA SUI and ETT"
          cents={totals.employer_taxes_cents}
        />
        <div className="flex items-baseline justify-between gap-4 border-t-2 border-ink py-4">
          <dt className="text-total font-semibold">Total cash needed</dt>
          <dd className="text-total m-0">
            <Money cents={totals.company_cost_cents} />
          </dd>
        </div>
      </dl>
      <p className="text-note m-0">
        Of that, <Money cents={totals.net_cents} /> is take-home pay and{" "}
        <Money cents={totals.employee_taxes_cents + totals.deductions_cents} /> is withheld from paychecks.
      </p>
    </section>
  );
}

function CostRow({ label, hint, cents }: { label: string; hint?: string; cents: number }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-line py-3">
      <dt className="flex flex-col">
        <span className="text-base text-ink">{label}</span>
        {hint && <span className="text-note">{hint}</span>}
      </dt>
      <dd className="m-0 text-base">
        <Money cents={cents} />
      </dd>
    </div>
  );
}

function WhatHappens() {
  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-heading m-0">What happens when you submit</h2>
      <div className="grid gap-6 [grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr))]">
        <Card eyebrow="First" title="Hours lock">
          <p className="m-0">Nobody can change the hours in this run, including you.</p>
        </Card>
        <Card eyebrow="Then" title="An Admin approves">
          <p className="m-0">They see a countdown to the deadline and can approve or cancel the run.</p>
        </Card>
        <Card eyebrow="Last" title="The run locks">
          <p className="m-0">Once it&apos;s approved, mistakes are fixed with a correction run.</p>
        </Card>
      </div>
    </section>
  );
}

const BUTTON_LABEL: Record<RunButton, { idle: string; busy: string }> = {
  submit: { idle: "Submit for approval", busy: "Submitting…" },
  return_to_draft: { idle: "Return to draft", busy: "Returning to draft…" },
  cancel: { idle: "Cancel run", busy: "Cancelling…" },
};

function Actions({ run, approvePanelOwnsCancel }: { run: Run; approvePanelOwnsCancel: boolean }) {
  const queryClient = useQueryClient();
  const path = { params: { path: { run_id: run.id } } };
  const recalc = $api.useMutation("post", "/api/runs/{run_id}/recalculate");
  const submit = $api.useMutation("post", "/api/runs/{run_id}/submit");
  const back = $api.useMutation("post", "/api/runs/{run_id}/return-to-draft");
  const cancel = $api.useMutation("post", "/api/runs/{run_id}/cancel");
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);

  const busy = recalc.isPending || submit.isPending || back.isPending || cancel.isPending;
  // The Approve panel (C-09) has its own Cancel, so don't show two on a submitted run.
  const buttons = runButtons(run.allowed_actions).filter((b) => !(approvePanelOwnsCancel && b === "cancel"));
  const showRecalc = canRecalculate(run);
  if (buttons.length === 0 && !showRecalc) return null;

  const handlers = {
    onMutate: () => setActionError(null),
    onError: (e: unknown) => setActionError(runErrorMessage(e)),
    onSettled: () => void invalidateRunQueries(queryClient),
  };

  const fire: Record<RunButton, () => void> = {
    submit: () => submit.mutate({ ...path, body: {} }, handlers),
    return_to_draft: () => back.mutate({ ...path, body: {} }, handlers),
    cancel: () => setConfirmCancel(true),
  };
  const pending: Record<RunButton, boolean> = {
    submit: submit.isPending,
    return_to_draft: back.isPending,
    cancel: cancel.isPending,
  };

  return (
    <section aria-label="Run actions" className="flex flex-col gap-4 border-t-2 border-ink pt-8">
      {actionError && (
        <Banner tone="alert" title="That didn't work">
          {actionError}
        </Banner>
      )}
      <div className="flex flex-wrap items-center gap-4">
        {buttons.map((b) => (
          <Button
            key={b}
            variant={b === "submit" ? "primary" : b === "cancel" ? "quiet" : "secondary"}
            onClick={fire[b]}
            disabled={busy}
          >
            {pending[b] ? BUTTON_LABEL[b].busy : BUTTON_LABEL[b].idle}
          </Button>
        ))}
        {showRecalc && (
          <Button onClick={() => recalc.mutate(path, handlers)} disabled={busy}>
            {recalc.isPending ? "Recalculating…" : "Recalculate"}
          </Button>
        )}
        {showRecalc && (
          <span className="text-note">Recalculate after approving hours or changing someone&apos;s pay.</span>
        )}
      </div>
      <ConfirmDialog
        open={confirmCancel}
        title="Cancel this payroll run?"
        confirmLabel={cancel.isPending ? "Cancelling…" : "Cancel run"}
        cancelLabel="Keep it"
        busy={cancel.isPending}
        onCancel={() => setConfirmCancel(false)}
        onConfirm={() =>
          cancel.mutate(
            { ...path, body: {} },
            {
              ...handlers,
              onSettled: () => {
                setConfirmCancel(false);
                void invalidateRunQueries(queryClient);
              },
            },
          )
        }
      >
        Nobody gets paid from this run
        {run.state === "submitted" ? ", and its hours unlock so they can be fixed" : ""}.{" "}
        {run.period_start
          ? "You can create a new run for the same pay period afterwards."
          : `The ${formatDate(run.pay_date)} payment won't happen.`}
      </ConfirmDialog>
    </section>
  );
}
