"use client";
/**
 * One row per employee in a payroll run (C-08; C-09's approval screen reuses it). v2 canvas: the
 * table sits in a card, people get an avatar, and only the total row is emphasized. Amounts are
 * integer cents from the API, formatted with formatCents. The caller's own row gets "(you)".
 */
import Link from "next/link";

import { Person, Table, type TableColumn } from "@/components/ui";
import { canCorrectItem, correctionNewHref } from "@/features/corrections/helpers";
import type { Schemas } from "@/lib/api/client";
import { formatCents, formatHours } from "@/lib/money";

import { payBasis, people, sumItems } from "./run-format";

type Item = Schemas["RunItemOut"];

const COLUMNS: Array<TableColumn<Item>> = [
  {
    key: "employee",
    header: "Person",
    cell: (i) => (
      <Person
        name={i.employee_name}
        detail={[i.is_caller ? "You" : null, i.memo].filter(Boolean).join(". ") || undefined}
      />
    ),
  },
  { key: "basis", header: "Pay", muted: true, cell: (i) => <span className="text-sm">{payBasis(i, formatCents, formatHours)}</span> },
  { key: "gross", header: "Earned", numeric: true, cell: (i) => formatCents(i.gross_cents) },
  { key: "withheld", header: "Withheld", numeric: true, muted: true, cell: (i) => formatCents(i.gross_cents - i.net_cents) },
  { key: "net", header: "Takes home", numeric: true, cell: (i) => <span className="font-medium">{formatCents(i.net_cents)}</span> },
];

// C-10: on a PAID run, hourly rows (not the caller's own) link to the correction form. The link is
// quiet and the column has no visible header, so the money stays the loudest thing (D5).
const FIX_COLUMN: TableColumn<Item> = {
  key: "fix",
  header: "Fix a mistake",
  hideHeader: true,
  cell: (i) =>
    canCorrectItem(i) ? (
      <Link
        href={correctionNewHref(i.id)}
        className="whitespace-nowrap text-sm text-ink-muted underline decoration-line-strong underline-offset-4 hover:text-ink hover:decoration-ink"
      >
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
      minWidth={680}
      total={{
        employee: `Total for ${people(items.length)}`,
        gross: formatCents(t.gross),
        withheld: formatCents(t.withheld),
        net: formatCents(t.net),
      }}
    />
  );
}
