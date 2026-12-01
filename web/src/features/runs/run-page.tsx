"use client";

// Task C-08: run preview + submit (v2 canvas "Prepare and submit a run" / "Approve a run").
// Read the id with useParams<{ runId: string }>(). Fetch GET /api/runs/{run_id} and render buttons
// from `allowed_actions` only (never hard-code who can do what). Render <ApprovePanel run={run} />
// when the caller is an Admin and run.state !== "draft".
//
// Layout: back link, title, one lead line, the lifecycle track; then the pay table on the left and
// a summary card on the right that holds the money and the primary action, so Submit / Approve is
// on screen without scrolling (R4, A1).
//
// Recalculate is the one exception: it isn't a state transition, so it never appears in
// `allowed_actions`; canRecalculate() mirrors the API's own rule (draft + regular). Every mutation
// refetches the run, the runs list, pay periods, dashboard and timesheets (invalidateRunQueries),
// success or failure, so a stale page corrects itself after an "illegal_transition".
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";

import {
  BackCrumb,
  Banner,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LINK,
  LoadingState,
  Money,
  PageHeader,
  RunStateTracker,
} from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { $api, type Schemas } from "@/lib/api/client";
import { useMe } from "@/lib/session";

import { scheduleDay, scheduleRange, pacificDeadline } from "../schedule/dates";
import { ApprovePanel } from "./approve-panel";
import { CostRows } from "./cost-rows";
import { ItemsTable } from "./items-table";
import {
  canRecalculate,
  liveRunId,
  formatCutoff,
  formatDate,
  formatLongDate,
  people,
  runButtons,
  runErrorMessage,
  submitChecks,
  type Check,
  type RunButton,
} from "./run-format";
import { invalidateRunQueries } from "./run-queries";

type Run = Schemas["RunDetail"];

export function RunPage() {
  const { runId } = useParams<{ runId: string }>();
  const query = $api.useQuery("get", "/api/runs/{run_id}", { params: { path: { run_id: runId } } });
  const { data: me } = useMe();
  const error: unknown = query.error;

  if (query.isPending) return <LoadingState label="Loading payroll" />;
  if (error || !query.data) {
    return (
      <div className="flex max-w-2xl flex-col gap-4">
        <BackCrumb href="/payroll" label="Payroll" />
        <ErrorState error={{ detail: { message: runErrorMessage(error) } }} onRetry={() => void query.refetch()} />
      </div>
    );
  }

  const run = query.data;
  const isAdmin = me?.membership?.role === "admin";
  return <RunView run={run} showApprovePanel={isAdmin && run.state !== "draft"} />;
}

/** "Friday, Nov 13" (no year). */
function payDay(iso: string): string {
  return formatLongDate(iso).split(",").slice(0, 2).join(",");
}

/** What the run is, in the user's words (G9, C4): "Correction for Tomas Weber", not "Payroll for Nov 30". */
export function runTitle(run: Pick<Run, "run_type" | "pay_date" | "items">): string {
  const name = run.items[0]?.employee_name;
  switch (run.run_type) {
    case "correction":
      return name ? `Correction for ${name}` : "Correction";
    case "final":
      return name ? `Final paycheck for ${name}` : "Final paycheck";
    case "bonus":
      return `Payroll paid on ${payDay(run.pay_date)}`;
    default:
      return `Payroll for ${payDay(run.pay_date)}`;
  }
}

function RunLead({ run }: { run: Run }) {
  return <>{people(run.employee_count)}.{run.created_by_name ? ` Prepared by ${run.created_by_name}.` : ""}</>;
}

function RunView({ run, showApprovePanel }: { run: Run; showApprovePanel: boolean }) {
  const router = useRouter();
  const periods = $api.useQuery("get", "/api/pay-periods");
  const selectable = periods.data?.filter((p) => liveRunId(p)).sort((a, b) => b.start_date.localeCompare(a.start_date)) ?? [];
  const currentPeriod = selectable.find((p) => liveRunId(p) === run.id);
  const history = [
    run.created_by_name && `Created by ${run.created_by_name}`,
    run.submitted_by_name && `submitted by ${run.submitted_by_name}`,
    run.approved_by_name && `approved by ${run.approved_by_name}`,
  ].filter(Boolean);
  const paid = run.state === "paid";
  const fixable = paid && run.items.some((i) => i.pay_type === "hourly" && !i.is_caller);

  return (
    <div className="flex flex-col gap-8">
      <PageHeader back={{ href: "/payroll", label: "Payroll" }} title={runTitle(run)} lead={<div className="flex flex-col gap-2"><dl className="m-0 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm" aria-label="Payroll schedule">
        {run.period_start && run.period_end && <div className="flex flex-wrap items-baseline gap-1.5"><dt className="text-ink-muted">Work period</dt><dd className="m-0 text-ink"><button type="button" popoverTarget="work-period-options" aria-label="Choose work period" onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const menu = document.getElementById("work-period-options");
          if (menu) { menu.style.left = `${Math.max(16, Math.min(rect.left, window.innerWidth - 272))}px`; menu.style.top = `${rect.bottom + 4}px`; }
        }} className="inline-flex cursor-pointer items-center gap-1 rounded-sm border-0 bg-transparent p-0 text-sm text-ink hover:text-ink-soft focus-visible:outline-2 focus-visible:outline-offset-4">
          {scheduleRange(run.period_start!, run.period_end!)}<svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 9 6 6 6-6" /></svg>
        </button>
        <div id="work-period-options" popover="auto" aria-label="Work periods" className="m-0 w-64 max-w-[calc(100vw-2rem)] rounded-sm border border-line bg-card p-1 text-ink" style={{ inset: "auto", top: 0, left: 0 }} onToggle={(event) => { if (event.newState === "open") event.currentTarget.querySelector<HTMLButtonElement>('[aria-current="true"], button')?.focus(); }} onKeyDown={(event) => {
          if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
          const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
          const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
          const nextIndex = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
          event.preventDefault(); buttons[nextIndex]?.focus();
        }}>
          <div className="max-h-72 overflow-y-auto">
          {(selectable).map((p) => <button type="button" key={p.id} aria-current={p.id === currentPeriod?.id ? "true" : undefined} className="flex min-h-9 w-full items-center justify-between gap-3 rounded-sm border-0 bg-transparent px-2 py-1.5 text-left text-sm text-ink hover:bg-paper-alt focus-visible:bg-paper-alt focus-visible:outline-2 focus-visible:outline-offset-[-2px]" onClick={(event) => {
            if (liveRunId(p)) router.push(`/payroll/runs/${liveRunId(p)}`);
            event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
          }}>
            <span>{scheduleRange(p.start_date, p.end_date)}<span className="text-note ml-1.5">{p.end_date.slice(0, 4)}</span></span>
            <span className="text-note shrink-0">{p.id === currentPeriod?.id ? "Viewing" : p.regular_run_state ? p.regular_run_state.charAt(0).toUpperCase() + p.regular_run_state.slice(1) : "Not started"}</span>
          </button>)}
          </div>
        </div></dd></div>}
        {run.cutoff_at && <div className="flex flex-wrap items-baseline gap-1.5"><dt className="text-ink-muted">Approve by</dt><dd className="m-0 text-ink">{scheduleDay(pacificDeadline(run.cutoff_at).day)} · {pacificDeadline(run.cutoff_at).time}</dd></div>}
        <div className="flex flex-wrap items-baseline gap-1.5"><dt className="text-ink-muted">{!run.period_start ? "Separate payment" : paid ? "Pay date" : "Payday"}</dt><dd className="m-0 text-ink">{scheduleDay(run.pay_date)}</dd></div>
      </dl><span className="text-note"><RunLead run={run} /></span></div>} />

      <RunStateTracker state={run.state} />

      {run.at_risk && (
        <Banner tone="alert" title="At risk of a late paycheck">
          The approval deadline for this pay period has passed and the payroll isn&apos;t approved yet.
        </Banner>
      )}
      {run.state === "failed" && (
        <Banner tone="alert" title="The payment didn't go through">
          {run.failure_reason ?? "The payments provider rejected the payout."}
        </Banner>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <section aria-labelledby="items-h" className="flex min-w-0 flex-col gap-3">
          <h2 id="items-h" className="text-heading m-0">
            {run.state === "draft" ? "Preview" : "Pay in this run"}
          </h2>
          {run.items.length === 0 ? (
            <EmptyState title="Nobody is in this payroll yet">
              People appear here once they finish onboarding and, if hourly, have approved hours.
              {run.state === "draft" && " Then recalculate."}
            </EmptyState>
          ) : (
            <ItemsTable items={run.items} fixMistakeLinks={paid} />
          )}
          {fixable && (
            <p className="text-note m-0">
              Paid payroll never changes. If someone was paid too little, choose Fix a mistake next to them and the
              difference is paid in its own correction.
            </p>
          )}
          {history.length > 0 && <p className="text-note m-0">{history.join(", ")}.</p>}
        </section>

        <aside className="flex min-w-0 flex-col gap-6 lg:sticky lg:top-24">
          {showApprovePanel ? <ApprovePanel key={run.id} run={run} /> : <ManagerPanel run={run} />}
        </aside>
      </div>
    </div>
  );
}

function CheckList({ run }: { run: Run }) {
  const checks = submitChecks(run);
  return (
    <ul aria-label="Before you submit" className="m-0 flex list-none flex-col gap-3 p-0">
      {checks.map((c, i) => (
        <li key={i} className="flex items-start gap-2.5 text-sm">
          <CheckMark kind={c.kind} />
          <span className={cx(c.kind === "blocker" ? "font-medium text-ink" : c.kind === "fyi" ? "text-ink-soft" : "text-ink-muted")}>
            <span className="sr-only">{c.kind === "ok" ? "Done: " : c.kind === "blocker" ? "Needs attention: " : "Note: "}</span>
            {c.text}
            {c.kind === "blocker" && run.timesheets_unapproved > 0 && i === 0 && (
              <>
                {" "}
                <Link href="/timesheets" className={LINK}>
                  Go to Timesheets
                </Link>
              </>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

function CheckMark({ kind }: { kind: Check["kind"] }) {
  if (kind === "ok") {
    return (
      <span aria-hidden className="mt-px flex size-5 shrink-0 items-center justify-center rounded-full bg-ink">
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="var(--on-ink)" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 12l5 5 9-10" />
        </svg>
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className={cx(
        "mt-px flex size-5 shrink-0 items-center justify-center rounded-full border-[1.5px]",
        kind === "blocker" ? "border-ink" : "border-line-strong",
      )}
    >
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
        <path d="M12 7v6M12 17h.01" />
      </svg>
    </span>
  );
}

/** Summary card for a Payroll Manager (any state) and for an Admin on a draft. */
function ManagerPanel({ run }: { run: Run }) {
  switch (run.state) {
    case "draft":
      return (
        <Card title="Before you submit" level={2} className="gap-5">
          <CheckList run={run} />
          <div className="border-t border-line pt-1">
            <CostRows totals={run.totals} />
          </div>
          <Actions run={run} footnote="Submitting locks hours. An Admin then approves the payroll." />
        </Card>
      );
    case "submitted":
      return (
        <Card title="Waiting for approval" level={2} className="gap-5">
          <p className="m-0 text-sm text-ink-soft">
            Hours are locked. An Admin who didn&apos;t submit it reviews and approves it.
          </p>
          <CostRows totals={run.totals} />
          <Actions run={run} />
        </Card>
      );
    case "approved":
    case "processing":
      return (
        <Card title="Approved" level={2} className="gap-5">
          <p className="m-0 text-sm text-ink-soft">The money is on its way and the payroll is locked.</p>
          <CostRows totals={run.totals} settled />
        </Card>
      );
    case "paid":
      return (
        <Card title="Paid" level={2} className="gap-5">
          <p className="m-0 text-sm text-ink-soft">
            <Money cents={run.totals.net_cents} /> went to {people(run.employee_count)}
            {run.paid_at ? ` on ${formatCutoff(run.paid_at)}` : ""}. Paystubs are ready.
          </p>
          <CostRows totals={run.totals} settled />
        </Card>
      );
    case "failed":
      return (
        <Card title="Payment failed" level={2} className="gap-5">
          <p className="m-0 text-sm text-ink-soft">Nothing was paid. An Admin can retry it, and no one can be paid twice.</p>
          <CostRows totals={run.totals} />
        </Card>
      );
    case "cancelled":
      return (
        <Card title="Cancelled" level={2} className="gap-3">
          <p className="m-0 text-sm text-ink-soft">This payroll was cancelled. Nothing was paid.</p>
        </Card>
      );
  }
}

const BUTTON_LABEL: Record<RunButton, { idle: string; busy: string }> = {
  submit: { idle: "Submit for approval", busy: "Submitting…" },
  return_to_draft: { idle: "Return to draft", busy: "Returning to draft…" },
  cancel: { idle: "Cancel payroll", busy: "Cancelling…" },
};

function Actions({ run, footnote }: { run: Run; footnote?: string }) {
  const queryClient = useQueryClient();
  const path = { params: { path: { run_id: run.id } } };
  const recalc = $api.useMutation("post", "/api/runs/{run_id}/recalculate");
  const submit = $api.useMutation("post", "/api/runs/{run_id}/submit");
  const back = $api.useMutation("post", "/api/runs/{run_id}/return-to-draft");
  const cancel = $api.useMutation("post", "/api/runs/{run_id}/cancel");
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);

  const busy = recalc.isPending || submit.isPending || back.isPending || cancel.isPending;
  const buttons = runButtons(run.allowed_actions);
  const main = buttons.filter((b) => b !== "cancel");
  const canCancel = buttons.includes("cancel");
  const showRecalc = canRecalculate(run);
  if (buttons.length === 0 && !showRecalc) return null;

  const handlers = {
    onMutate: () => setActionError(null),
    onError: (e: unknown) => setActionError(runErrorMessage(e)),
    onSettled: () => void invalidateRunQueries(queryClient),
  };

  const fire: Record<Exclude<RunButton, "cancel">, () => void> = {
    submit: () => submit.mutate({ ...path, body: {} }, handlers),
    return_to_draft: () => back.mutate({ ...path, body: {} }, handlers),
  };
  const pending: Record<RunButton, boolean> = {
    submit: submit.isPending,
    return_to_draft: back.isPending,
    cancel: cancel.isPending,
  };

  return (
    <section aria-label="Payroll actions" className="flex flex-col gap-3">
      {actionError && (
        <Banner tone="alert" title="That didn't work">
          {actionError}
        </Banner>
      )}
      {main.map((b) => (
        <Button key={b} block variant={b === "submit" ? "primary" : "secondary"} onClick={fire[b as Exclude<RunButton, "cancel">]} disabled={busy}>
          {pending[b] ? BUTTON_LABEL[b].busy : BUTTON_LABEL[b].idle}
        </Button>
      ))}
      {showRecalc && (
        <Button block onClick={() => recalc.mutate(path, handlers)} disabled={busy}>
          {recalc.isPending ? "Recalculating…" : "Recalculate"}
        </Button>
      )}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <p className="text-note m-0 flex-[1_1_12rem]">
          {footnote ?? ""}
          {showRecalc ? `${footnote ? " " : ""}Recalculate after approving hours or changing pay.` : ""}
        </p>
        {canCancel && (
          <Button variant="quiet" size="sm" onClick={() => setConfirmCancel(true)} disabled={busy}>
            {BUTTON_LABEL.cancel.idle}
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={confirmCancel}
        title="Cancel this payroll?"
        confirmLabel={cancel.isPending ? "Cancelling…" : "Cancel payroll"}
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
        Nobody gets paid from it
        {run.state === "submitted" ? ", and its hours unlock so they can be fixed" : ""}.{" "}
        {run.period_start
          ? "You can start a new payroll for the same pay period afterwards."
          : `The ${formatDate(run.pay_date)} payment won't happen.`}
      </ConfirmDialog>
    </section>
  );
}
