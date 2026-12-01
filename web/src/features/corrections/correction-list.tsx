"use client";
/**
 * Corrections list (C-10, v2 canvas). Newest first (GET /api/corrections). Each row
 * links to the correction run, where the Payroll Manager submits it for approval and an Admin
 * approves it. Corrections start from a paid run's "Fix a mistake" link, not from here.
 */
import Link from "next/link";

import { EmptyState, ErrorState, LINK, LoadingState, PageHeader, Person, Table, Tag, type TableColumn } from "@/components/ui";
import type { Schemas } from "@/lib/api/client";
import { $api } from "@/lib/api/client";
import { formatCents } from "@/lib/money";

import { correctionStatusLabel, correctionReasonLabel } from "../paystubs/paystub-logic";
import { formatDate } from "../runs/run-format";
import { correctionBasis, correctionErrorMessage, correctionRunLinkLabel, isOpenCorrection } from "./helpers";

type Correction = Schemas["CorrectionOut"];

const COLUMNS: Array<TableColumn<Correction>> = [
  { key: "employee", header: "Person", cell: (c) => <Person name={c.employee_name} /> },
  { key: "original", header: "Payment path", cell: (c) => <span className="flex flex-col gap-1">
    <Link href={`/payroll/runs/${c.original_run_id}`} className={LINK}>{formatDate(c.original_pay_date)} paycheck</Link>
    <span className="text-note">→ Separate correction · {correctionReasonLabel(c.reason)}, {correctionBasis(c)}</span>
  </span> },
  { key: "gross", header: "Additional pay", numeric: true, cell: (c) => formatCents(c.gross_cents) },
  { key: "net", header: "Take home", numeric: true, cell: (c) => formatCents(c.net_cents) },
  { key: "status", header: "Status", cell: (c) => <Tag tone={c.status === "in_review" ? "solid" : isOpenCorrection(c) ? "outline" : "quiet"}>{correctionStatusLabel(c.status)}</Tag> },
  { key: "run", header: "Correction run", hideHeader: true, numeric: true, cell: (c) => <Link href={`/payroll/runs/${c.correction_run_id}`} className={LINK}>{correctionRunLinkLabel(c)}<span className="sr-only"> for {c.employee_name}</span></Link> },
];

export function CorrectionList() {
  const query = $api.useQuery("get", "/api/corrections");
  const error: unknown = query.error;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Corrections"
        lead="Paid payroll never changes. A mistake is fixed with its own run that points back to the original paycheck."
      />

      {query.isPending ? (
        <LoadingState layout="table" label="Loading corrections" />
      ) : error || !query.data ? (
        <ErrorState
          error={{ detail: { message: correctionErrorMessage(error) } }}
          title="We couldn't load corrections"
          onRetry={() => void query.refetch()}
        />
      ) : query.data.length === 0 ? (
        <EmptyState title="No corrections yet" level={2}>
          To pay missed hours, open a paid payroll and choose <strong className="font-medium text-ink">Fix a mistake</strong> next
          to the person.{" "}
          <Link href="/payroll" className={LINK}>
            Go to payroll
          </Link>
        </EmptyState>
      ) : (
        <Table caption="Corrections, newest first" columns={COLUMNS} rows={query.data} rowKey={(c) => c.id} minWidth={720} />
      )}
    </div>
  );
}
