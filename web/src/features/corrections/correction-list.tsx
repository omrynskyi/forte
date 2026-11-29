"use client";
/**
 * Corrections list (C-10, design: Mgr-Correction). Newest first (GET /api/corrections). Each row
 * links to the correction run, where the Payroll Manager submits it for approval and an Admin
 * approves it. Corrections start from a paid run's "Fix a mistake" link, not from here.
 */
import Link from "next/link";

import { EmptyState, ErrorState, LoadingState, PageHeader, Table, type TableColumn } from "@/components/ui";
import type { Schemas } from "@/lib/api/client";
import { $api } from "@/lib/api/client";
import { formatCents } from "@/lib/money";

import { correctionStatusLabel, correctionReasonLabel } from "../paystubs/paystub-logic";
import { formatDate } from "../runs/run-format";
import { correctionBasis, correctionErrorMessage, correctionRunLinkLabel, isOpenCorrection } from "./helpers";

type Correction = Schemas["CorrectionOut"];

const LINK = "font-semibold underline underline-offset-3 hover:decoration-2";

const COLUMNS: Array<TableColumn<Correction>> = [
  {
    key: "status",
    header: "Status",
    cell: (c) => (
      <span className={isOpenCorrection(c) ? "font-semibold" : undefined}>{correctionStatusLabel(c.status)}</span>
    ),
  },
  { key: "employee", header: "Employee", cell: (c) => <strong>{c.employee_name}</strong> },
  {
    key: "original",
    header: "Original paycheck",
    cell: (c) => (
      <Link href={`/payroll/runs/${c.original_run_id}`} className={LINK}>
        {formatDate(c.original_pay_date)}
      </Link>
    ),
  },
  {
    key: "reason",
    header: "Reason",
    cell: (c) => (
      <div className="flex flex-col gap-1">
        <span>{correctionReasonLabel(c.reason)}</span>
        <span className="text-note">{correctionBasis(c)}</span>
      </div>
    ),
  },
  { key: "gross", header: "Earned", numeric: true, cell: (c) => formatCents(c.gross_cents) },
  { key: "net", header: "Take home", numeric: true, cell: (c) => formatCents(c.net_cents) },
  {
    key: "run",
    header: "Correction run",
    cell: (c) => (
      <Link href={`/payroll/runs/${c.correction_run_id}`} className={LINK}>
        {correctionRunLinkLabel(c)}
        <span className="sr-only"> for {c.employee_name}</span>
      </Link>
    ),
  },
];

export function CorrectionList() {
  const query = $api.useQuery("get", "/api/corrections");
  const error: unknown = query.error;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-12">
      <PageHeader
        eyebrow="Corrections"
        title="Corrections"
        lead="Approved runs lock, so a mistake is fixed with a new run that points back to the original."
      />

      <section className="flex flex-col gap-4">
        <h2 className="text-heading m-0">All corrections</h2>
        {query.isPending ? (
          <LoadingState label="Loading corrections" />
        ) : error || !query.data ? (
          <ErrorState
            error={{ detail: { message: correctionErrorMessage(error) } }}
            title="We couldn't load corrections"
            onRetry={() => void query.refetch()}
          />
        ) : query.data.length === 0 ? (
          <EmptyState title="No corrections yet">
            To fix missed hours, open a paid payroll run and choose <strong>Fix a mistake</strong> next to the
            person.{" "}
            <Link href="/payroll" className="underline underline-offset-3 hover:decoration-2">
              Go to payroll runs
            </Link>
          </EmptyState>
        ) : (
          <Table
            caption="Corrections, newest first"
            columns={COLUMNS}
            rows={query.data}
            rowKey={(c) => c.id}
          />
        )}
      </section>
    </div>
  );
}
