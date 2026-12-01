"use client";
/** Tab 1 of History: every payroll run, newest pay date first (GET /api/runs, REP-1). */
import Link from "next/link";

import { EmptyState, ErrorState, LINK, LoadingState, Tag } from "@/components/ui";
import { $api } from "@/lib/api/client";

import { formatCents } from "@/lib/money";

import { formatDate, formatPeriod, runStatusTag } from "../runs/run-format";
import { runHref, runTypeLabel } from "./helpers";
import { RunTable } from "../runs/run-table";

export function RunsTab() {
  const query = $api.useQuery("get", "/api/runs", {});

  if (query.isPending) return <LoadingState layout="table" label="Loading payroll" />;
  if (query.error || !query.data) {
    return <ErrorState error={query.error} title="We couldn't load payroll" onRetry={() => void query.refetch()} />;
  }
  if (query.data.length === 0) {
    return (
      <EmptyState title="No payroll yet">
        Once you start a payroll it&apos;s listed here, and it stays here after it&apos;s paid.{" "}
        <Link href="/payroll" className={LINK}>
          Go to payroll
        </Link>
      </EmptyState>
    );
  }
  const runs = query.data;
  return (
    <>
      <ul aria-label="Payroll runs, newest pay date first" className="m-0 grid list-none gap-3 p-0 sm:hidden">
        {runs.map((run) => {
          const status = runStatusTag(run.state);
          return (
            <li key={run.id} className="rounded-lg border border-line-strong bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link href={runHref(run.id)} className={`text-lg font-semibold ${LINK}`}>
                  {formatDate(run.pay_date)}<span className="sr-only">, open payroll</span>
                </Link>
                <Tag tone={status.tone}>{status.label}</Tag>
              </div>
              <p className="mt-2 mb-0 text-sm font-medium">{runTypeLabel(run, runs)}</p>
              <p className="text-note m-0">{formatPeriod(run.period_start, run.period_end) ?? "Outside the schedule"}</p>
              {run.at_risk && <p className="mt-2 mb-0 text-sm font-medium text-alert">At risk of a late paycheck</p>}
              <dl className="mt-3 mb-0 flex flex-wrap gap-x-5 gap-y-2 border-t border-line pt-3">
                {[
                  ["People", run.employee_count],
                  ["Take home", formatCents(run.totals.net_cents)],
                  ["Company cost", formatCents(run.totals.company_cost_cents)],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-note">{label}</dt>
                    <dd className="num m-0 text-sm font-medium">{value}</dd>
                  </div>
                ))}
              </dl>
            </li>
          );
        })}
      </ul>
      <div className="hidden sm:block"><RunTable runs={runs} /></div>
    </>
  );
}
