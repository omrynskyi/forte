"use client";
/**
 * One row per employee in a payroll run (C-08; C-09's approval screen reuses it). Design: the
 * "Preview" table in Mgr-Run. Amounts are integer cents from the API, formatted with formatCents.
 * The caller's own row gets "(you)" from `is_caller`, so an Admin can see their own pay is in it.
 */
import Link from "next/link";

import { Table, type TableColumn } from "@/components/ui";
import { canCorrectItem, correctionNewHref } from "@/features/corrections/helpers";
import type { Schemas } from "@/lib/api/client";
import { formatCents, formatHours } from "@/lib/money";

import { payBasis, people, sumItems } from "./run-format";

type Item = Schemas["RunItemOut"];

const COLUMNS: Array<TableColumn<Item>> = [
  {
    key: "employee",
    header: "Employee",
    cell: (i) => (
      <div className="flex flex-col gap-1">
        <span>
          <strong>{i.employee_name}</strong>
          {i.is_caller && <span className="ml-1 text-[13px] text-ink-muted">(you)</span>}
        </span>
        {i.memo && <span className="text-note">{i.memo}</span>}
      </div>
    ),
  },
  { key: "basis", header: "How they're paid", muted: true, cell: (i) => payBasis(i, formatCents, formatHours) },
  { key: "gross", header: "Earned", numeric: true, cell: (i) => formatCents(i.gross_cents) },
  { key: "withheld", header: "Withheld", numeric: true, muted: true, cell: (i) => formatCents(i.gross_cents - i.net_cents) },
  { key: "net", header: "Take home", numeric: true, cell: (i) => formatCents(i.net_cents) },
];

// C-10: on a PAID run, hourly rows (not the caller's own) link to the correction form.
const FIX_COLUMN: TableColumn<Item> = {
  key: "fix",
  header: "Mistake?",
  cell: (i) =>
    canCorrectItem(i) ? (
      <Link href={correctionNewHref(i.id)} className="underline underline-offset-3 hover:decoration-2">
        Fix a mistake<span className="sr-only"> for {i.employee_name}</span>
      </Link>
    ) : null,
};

export function ItemsTable({
  items,
  caption = "Pay for each employee in this run",
  fixMistakeLinks = false,
}: {
  items: Item[];
  caption?: string;
  /** Add a "Fix a mistake" link per eligible row. Pass it only for PAID runs. */
  fixMistakeLinks?: boolean;
}) {
  const t = sumItems(items);
  return (
    <Table
      caption={caption}
      columns={fixMistakeLinks ? [...COLUMNS, FIX_COLUMN] : COLUMNS}
      rows={items}
      rowKey={(i) => i.id}
      total={{
        employee: `Total for ${people(items.length)}`,
        gross: formatCents(t.gross),
        withheld: formatCents(t.withheld),
        net: formatCents(t.net),
      }}
    />
  );
}
