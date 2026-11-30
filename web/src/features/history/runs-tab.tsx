"use client";
/** Tab 1 of History and audit: every payroll run, newest pay date first (GET /api/runs, REP-1). */
import Link from "next/link";

import { EmptyState, ErrorState, LoadingState, StatusPill, Table } from "@/components/ui";
import type { TableColumn } from "@/components/ui";
import { $api } from "@/lib/api/client";
import { formatCents } from "@/lib/money";

import { formatDate, RUN_STATE_LABEL } from "../runs/run-format";
import { isOpenRunState, runHref, runTypeLabel, type RunSummary } from "./helpers";

function columns(all: readonly RunSummary[]): Array<TableColumn<RunSummary>> {
  return [
    {
      key: "pay_date",
      header: "Pay date",
      cell: (r) => (
        <Link href={runHref(r.id)} className="font-bold underline underline-offset-3 hover:decoration-2">
          {formatDate(r.pay_date)}
          <span className="sr-only">, open run</span>
        </Link>
      ),
    },
    { key: "type", header: "Type", muted: true, cell: (r) => runTypeLabel(r, all) },
    {
      key: "state",
      header: "Status",
      cell: (r) => <StatusPill current={isOpenRunState(r.state)}>{RUN_STATE_LABEL[r.state]}</StatusPill>,
    },
    { key: "people", header: "People", numeric: true, cell: (r) => r.employee_count },
    { key: "gross", header: "Gross pay", numeric: true, cell: (r) => formatCents(r.totals.gross_cents) },
    { key: "net", header: "Net pay", numeric: true, cell: (r) => formatCents(r.totals.net_cents) },
    { key: "cost", header: "Company cost", numeric: true, cell: (r) => formatCents(r.totals.company_cost_cents) },
  ];
}

export function RunsTab() {
  const query = $api.useQuery("get", "/api/runs", {});

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-heading m-0">Payroll runs</h2>
        <p className="m-0 text-base text-ink-soft">
          Past payrolls stay exactly as they were approved. Corrections show up as their own runs.
        </p>
      </div>
      {query.isPending ? (
        <LoadingState label="Loading payroll runs" />
      ) : query.error || !query.data ? (
        <ErrorState error={query.error} title="We couldn't load payroll runs" onRetry={() => void query.refetch()} />
      ) : query.data.length === 0 ? (
        <EmptyState title="No payroll runs yet">
          Once you start a payroll it will be listed here, and it stays here after it is paid.{" "}
          <Link href="/payroll" className="underline underline-offset-3 hover:decoration-2">
            Go to payroll
          </Link>
        </EmptyState>
      ) : (
        <Table
          caption="Payroll runs, newest pay date first"
          columns={columns(query.data)}
          rows={query.data}
          rowKey={(r) => r.id}
        />
      )}
    </section>
  );
}
