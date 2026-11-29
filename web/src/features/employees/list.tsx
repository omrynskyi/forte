"use client";

// C-05: the team table (docs/design/screens/Mgr-Employees.dc.html). Search is client-side: the list
// is one small company, so filtering the loaded rows is instant.
import Link from "next/link";
import { useId, useMemo, useState } from "react";

import { EmptyState, ErrorState, LoadingState, Table, TextField } from "@/components/ui";
import type { TableColumn } from "@/components/ui";
import { $api } from "@/lib/api/client";
import type { Schemas } from "@/lib/api/client";

import { filterEmployees, formatPay, missingLabels, statusLabel } from "./helpers";

type Row = Schemas["EmployeeListItem"];

const COLUMNS: Array<TableColumn<Row>> = [
  {
    key: "name",
    header: "Name",
    cell: (r) => (
      <Link href={`/employees/${r.id}`} className="font-bold underline underline-offset-3">
        {r.name}
      </Link>
    ),
  },
  { key: "title", header: "Title", muted: true, cell: (r) => r.job_title },
  { key: "pay", header: "Pay", muted: true, cell: (r) => formatPay(r.pay_type, r.pay_amount_cents) },
  { key: "status", header: "Status", cell: (r) => statusLabel(r.status, r.membership_status) },
  {
    key: "onboarding",
    header: "Ready to be paid",
    cell: (r) =>
      r.ready ? (
        "Ready"
      ) : (
        <div>
          <span className="sr-only">Missing: </span>
          <ul className="m-0 list-none p-0 text-ink-soft">
            {missingLabels(r.missing).map((label) => (
              <li key={label}>{label}</li>
            ))}
          </ul>
        </div>
      ),
  },
];

export function EmployeeList() {
  const list = $api.useQuery("get", "/api/employees", {});
  const { data, isPending, error } = list;
  const retry = () => void list.refetch();
  const [query, setQuery] = useState("");
  const countId = useId();
  const rows = useMemo(() => filterEmployees(data ?? [], query), [data, query]);

  if (isPending) return <LoadingState label="Loading your team" />;
  if (error) return <ErrorState error={error} onRetry={retry} title="We couldn't load your team" />;
  if (data.length === 0) {
    return (
      <EmptyState title="No employees yet">
        Add your first employee below. They get an email to finish onboarding.
      </EmptyState>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <TextField
        label="Search by name"
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Start typing a name"
        autoComplete="off"
        aria-controls={countId}
        className="max-w-md"
      />
      <p id={countId} role="status" className="text-note m-0">
        {query.trim() === ""
          ? `${data.length} ${data.length === 1 ? "person" : "people"}`
          : `${rows.length} of ${data.length} shown`}
      </p>
      {rows.length === 0 ? (
        <EmptyState title="No one matches that search">
          Check the spelling, or clear the search to see everyone.
        </EmptyState>
      ) : (
        <Table caption="Employees" columns={COLUMNS} rows={rows} rowKey={(r) => r.id} />
      )}
      <p className="text-note m-0">Former employees keep read-only access to their documents.</p>
    </div>
  );
}
