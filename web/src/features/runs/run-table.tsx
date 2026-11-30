"use client";
/**
 * Every payroll run in one table (v2 canvas "Payroll history"): payday, what it was, status tag,
 * people and money. The Payroll page and the History tab both use it, so one run reads the same
 * everywhere (P5).
 */
import Link from "next/link";

import { Table, Tag, type TableColumn } from "@/components/ui";
import type { Schemas } from "@/lib/api/client";
import { formatCents } from "@/lib/money";

import { runTypeLabel } from "../history/helpers";
import { formatDate, formatPeriod, runStatusTag } from "./run-format";

type Run = Schemas["RunSummary"];

const OPEN = new Set(["draft", "submitted", "failed"]);

function columns(all: readonly Run[]): Array<TableColumn<Run>> {
  return [
    {
      key: "pay_date",
      header: "Payday",
      cell: (r) => (
        <Link href={`/payroll/runs/${r.id}`} className="font-medium text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink">
          {formatDate(r.pay_date)}
          <span className="sr-only">, open payroll</span>
        </Link>
      ),
    },
    {
      key: "type",
      header: "Payroll",
      cell: (r) => (
        <span className="flex flex-col">
          <span>{runTypeLabel(r, all)}</span>
          <span className="text-note">{formatPeriod(r.period_start, r.period_end) ?? "Outside the schedule"}</span>
        </span>
      ),
    },
    {
      key: "state",
      header: "Status",
      cell: (r) => {
        const tag = runStatusTag(r.state);
        return (
          <span className="flex flex-col gap-1">
            <Tag tone={tag.tone}>{tag.label}</Tag>
            {r.at_risk && <span className="text-[13px] font-medium text-alert">At risk of a late paycheck</span>}
          </span>
        );
      },
    },
    { key: "people", header: "People", numeric: true, cell: (r) => r.employee_count },
    { key: "net", header: "Take home", numeric: true, cell: (r) => formatCents(r.totals.net_cents) },
    { key: "cost", header: "Company cost", numeric: true, cell: (r) => formatCents(r.totals.company_cost_cents) },
  ];
}

export function RunTable({ runs, caption = "Payroll runs, newest pay date first" }: { runs: Run[]; caption?: string }) {
  return (
    <Table
      caption={caption}
      columns={columns(runs)}
      rows={runs}
      rowKey={(r) => r.id}
      minWidth={760}
      marked={(r) => OPEN.has(r.state)}
    />
  );
}
