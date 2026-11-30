"use client";
/**
 * Payroll list (C-08, v2 canvas "Payroll"). Every run, newest pay date first (GET /api/runs), plus
 * "Start <pay date> payroll" for the next open pay period (GET /api/pay-periods), with its
 * approval deadline as the lead's one emphasized fact (P3). The next
 * period uses the dashboard's rule (see nextOpenPeriod). Creating a run builds its items right away
 * (POST /api/runs, state draft) and opens the run page.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useRouter } from "next/navigation";

import { Banner, Button, EmptyState, ErrorState, LoadingState, PageHeader } from "@/components/ui";
import { $api } from "@/lib/api/client";

import {
  formatShortDate,
  liveRunId,
  nextOpenPeriod,
  RUN_STATE_LABEL,
  runErrorMessage,
  type PayPeriod,
} from "./run-format";
import { invalidateRunQueries } from "./run-queries";
import { scheduleDay, scheduleRange, pacificDeadline } from "../schedule/dates";
import { RunTable } from "./run-table";

export function RunList() {
  const runsQuery = $api.useQuery("get", "/api/runs");
  const periodsQuery = $api.useQuery("get", "/api/pay-periods");
  // Generated error types are `never`; real errors are API bodies.
  const runsError: unknown = runsQuery.error;
  const periodsError: unknown = periodsQuery.error;

  const [selectedPeriod, setSelectedPeriod] = useState<string | null>(null);
  const next = periodsQuery.data ? periodsQuery.data.find((p) => p.id === selectedPeriod) ?? nextOpenPeriod(periodsQuery.data) : null;
  const shownRuns = selectedPeriod && next ? runsQuery.data?.filter((r) => r.period_start === next.start_date && r.period_end === next.end_date) : runsQuery.data;

  return (
    <div className="flex flex-col gap-10">
      <PageHeader
        title="Payroll"
        lead={next && <dl className="m-0 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm" aria-label="Payroll schedule">
        <div className="flex flex-wrap items-baseline gap-1.5"><dt className="text-ink-muted">Work period</dt><dd className="m-0 text-ink"><button type="button" popoverTarget="work-period-options" aria-label="Choose work period" onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const menu = document.getElementById("work-period-options");
          if (menu) { menu.style.left = `${Math.max(16, Math.min(rect.left, window.innerWidth - 272))}px`; menu.style.top = `${rect.bottom + 4}px`; }
        }} className="inline-flex cursor-pointer items-center gap-1 rounded-sm border-0 bg-transparent p-0 text-sm text-ink hover:text-ink-soft focus-visible:outline-2 focus-visible:outline-offset-4">
          {scheduleRange(next.start_date, next.end_date)}<svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 9 6 6 6-6" /></svg>
        </button>
        <div id="work-period-options" popover="auto" aria-label="Work periods" className="m-0 w-64 max-w-[calc(100vw-2rem)] rounded-sm border border-line bg-card p-1 text-ink" style={{ inset: "auto", top: 0, left: 0 }} onToggle={(event) => { if (event.newState === "open") event.currentTarget.querySelector<HTMLButtonElement>('[aria-current="true"], button')?.focus(); }} onKeyDown={(event) => {
          if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
          const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
          const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
          const nextIndex = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
          event.preventDefault(); buttons[nextIndex]?.focus();
        }}>
          <div className="max-h-72 overflow-y-auto">
          {(periodsQuery.data?.slice().sort((a, b) => b.start_date.localeCompare(a.start_date)) ?? []).map((p) => <button type="button" key={p.id} aria-current={p.id === next.id ? "true" : undefined} className="flex min-h-9 w-full items-center justify-between gap-3 rounded-sm border-0 bg-transparent px-2 py-1.5 text-left text-sm text-ink hover:bg-paper-alt focus-visible:bg-paper-alt focus-visible:outline-2 focus-visible:outline-offset-[-2px]" onClick={(event) => {
            setSelectedPeriod(p.id);
            event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
          }}>
            <span>{scheduleRange(p.start_date, p.end_date)}<span className="text-note ml-1.5">{p.end_date.slice(0, 4)}</span></span>
            <span className="text-note shrink-0">{p.id === next.id ? "Viewing" : p.regular_run_state ? p.regular_run_state.charAt(0).toUpperCase() + p.regular_run_state.slice(1) : "Not started"}</span>
          </button>)}
          </div>
        </div></dd></div>
        <div className="flex flex-wrap items-baseline gap-1.5"><dt className="text-ink-muted">Approve by</dt><dd className="m-0 text-ink">{scheduleDay(pacificDeadline(next.cutoff_at).day)} · {pacificDeadline(next.cutoff_at).time}</dd></div>
        <div className="flex flex-wrap items-baseline gap-1.5"><dt className="text-ink-muted">Payday</dt><dd className="m-0 text-ink">{scheduleDay(next.pay_date)}</dd></div>
      </dl>}
        actions={next ? <NextAction key={next.id} period={next} /> : undefined}
      />

      {periodsQuery.isPending ? (
        <LoadingState label="Loading pay periods" />
      ) : periodsError ? (
        <ErrorState error={periodsError} title="We couldn't load pay periods" onRetry={() => void periodsQuery.refetch()} />
      ) : next ? null : (
        <Banner title="No pay periods yet">
          Finish company setup to choose a pay schedule. Pay periods appear here once it&apos;s set.
        </Banner>
      )}

      <section aria-labelledby="runs-h" className="flex flex-col gap-4">
        <h2 id="runs-h" className="text-heading m-0">
          {selectedPeriod ? "Payroll for this work period" : "All payroll"}
        </h2>
        {runsQuery.isPending ? (
          <LoadingState label="Loading payroll" />
        ) : runsError || !runsQuery.data ? (
          <ErrorState error={runsError} title="We couldn't load payroll" onRetry={() => void runsQuery.refetch()} />
        ) : shownRuns?.length === 0 ? (
          <EmptyState title="No payroll yet">Payroll you start shows up here with its status and totals.</EmptyState>
        ) : (
          <RunTable runs={shownRuns ?? []} />
        )}
        {selectedPeriod && <Button variant="quiet" onClick={() => setSelectedPeriod(null)} className="self-start">Show all payroll</Button>}
        <p className="text-note m-0">Paid payroll never changes. Fixes appear as their own correction runs.</p>
      </section>
    </div>
  );
}

function NextAction({ period }: { period: PayPeriod }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const create = $api.useMutation("post", "/api/runs");
  const createError: unknown = create.error;
  const existing = liveRunId(period);

  function onCreate() {
    create.mutate(
      { body: { run_type: "regular", pay_period_id: period.id } },
      {
        onSuccess: (run) => router.push(`/payroll/runs/${run.id}`),
        onSettled: () => void invalidateRunQueries(queryClient),
      },
    );
  }

  return (
    <div className="flex flex-col items-end gap-2">
      {existing ? (
        <Button variant="primary" onClick={() => router.push(`/payroll/runs/${existing}`)}>
          Open {formatShortDate(period.pay_date)} payroll
        </Button>
      ) : (
        <Button variant="primary" onClick={onCreate} disabled={create.isPending}>
          {create.isPending ? "Starting payroll…" : `Start ${formatShortDate(period.pay_date)} payroll`}
        </Button>
      )}
      {existing && (
        <span className="text-note">
          Already started. {RUN_STATE_LABEL[period.regular_run_state as keyof typeof RUN_STATE_LABEL] ?? "In progress"}.
        </span>
      )}
      {create.isError && (
        <Banner tone="alert" title="The payroll wasn't started">
          {runErrorMessage(createError)}
        </Banner>
      )}
    </div>
  );
}
