"use client";

// C-05: Employees (v2 canvas "Employees"). Title + a one-line count, "Add employee" in the header
// (the form opens on demand instead of filling half the page, E5), a filter and a search box, then
// one table. Status and readiness are one column: "Needs setup" is the loud tag, "Ready" the quiet
// one (E4, G6). Search is client-side: the list is one small company, so filtering is instant.
import Link from "next/link";
import { useId, useMemo, useState } from "react";

import { Button, EmptyState, ErrorState, LoadingState, PageHeader, Person, Segmented, Table, Tag, TextField } from "@/components/ui";
import type { TableColumn } from "@/components/ui";
import { $api } from "@/lib/api/client";
import type { Schemas } from "@/lib/api/client";

import { AddEmployee } from "./add-employee";
import { filterEmployees, formatPay, missingLabels } from "./helpers";

type Row = Schemas["EmployeeListItem"];
type Filter = "active" | "setup" | "former";

const isFormer = (r: Row) => r.status === "terminated";
const needsSetup = (r: Row) => !isFormer(r) && !r.ready;

function StatusCell({ r }: { r: Row }) {
  if (isFormer(r)) return <Tag tone="quiet">Former</Tag>;
  if (!r.ready) {
    const missing = missingLabels(r.missing);
    return (
      <span className="flex flex-col gap-1">
        <Tag tone="solid">Needs setup</Tag>
        <span className="text-note">
          {missing.length > 0 && `Missing ${missing.length} ${missing.length === 1 ? "item" : "items"}: ${missing.join(", ")}`}
        </span>
      </span>
    );
  }
  if (r.membership_status === "invited") return <Tag tone="quiet">Invited</Tag>;
  return <Tag>Ready</Tag>;
}

const COLUMNS: Array<TableColumn<Row>> = [
  {
    key: "name",
    header: "Person",
    cell: (r) => (
      <Link href={`/employees/${r.id}`} className="group block rounded-sm">
        <Person
          name={r.name}
          detail={r.job_title}
        />
        <span className="sr-only">, open record</span>
      </Link>
    ),
  },
  { key: "pay", header: "Pay", cell: (r) => <span className="num">{formatPay(r.pay_type, r.pay_amount_cents)}</span> },
  { key: "status", header: "Payroll", cell: (r) => <StatusCell r={r} /> },
  {
    key: "open",
    header: "Open",
    hideHeader: true,
    numeric: true,
    cell: (r) => (
      <Link
        href={`/employees/${r.id}`}
        tabIndex={-1}
        aria-hidden
        className="text-sm font-medium text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink"
      >
        Open
      </Link>
    ),
  },
];

export function EmployeeList() {
  const list = $api.useQuery("get", "/api/employees", {});
  const { data, isPending, error } = list;
  const retry = () => void list.refetch();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("active");
  const [adding, setAdding] = useState(false);
  const countId = useId();
  const searchId = useId();

  const all = useMemo(() => data ?? [], [data]);
  const counts = {
    active: all.filter((r) => !isFormer(r)).length,
    setup: all.filter(needsSetup).length,
    former: all.filter(isFormer).length,
  };
  const rows = useMemo(() => {
    const inFilter = all.filter((r) => (filter === "former" ? isFormer(r) : filter === "setup" ? needsSetup(r) : !isFormer(r)));
    return filterEmployees(inFilter, query);
  }, [all, filter, query]);

  const ready = counts.active - counts.setup;
  const lead = data
    ? data.length === 0
      ? "Add people, set their pay and send invites."
      : `${counts.active} ${counts.active === 1 ? "person" : "people"}. ${ready} ready for payroll${
          counts.setup > 0 ? `, ${counts.setup} still ${counts.setup === 1 ? "has" : "have"} onboarding to finish` : ""
        }.`
    : undefined;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Employees"
        lead={lead}
        actions={
          <Button variant={adding ? "secondary" : "primary"} aria-expanded={adding} aria-controls="add-employee" onClick={() => setAdding((v) => !v)}>
            {adding ? "Close" : "Add employee"}
          </Button>
        }
      />

      {adding && <AddEmployee id="add-employee" />}

      {error ? (
        <ErrorState error={error} onRetry={retry} title="We couldn't load your team" />
      ) : data?.length === 0 ? (
        <EmptyState title="No employees yet">
          Choose <strong className="font-medium text-ink">Add employee</strong>. They get an email to finish onboarding.
        </EmptyState>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Segmented
              label="Show"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "active", label: "Active", count: isPending ? undefined : counts.active },
                { value: "setup", label: "Needs setup", count: isPending ? undefined : counts.setup },
                { value: "former", label: "Former", count: isPending ? undefined : counts.former },
              ]}
            />
            <TextField
              id={searchId}
              label="Search employees"
              hideLabel
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by name"
              autoComplete="off"
              aria-controls={countId}
              className="w-full sm:w-80"
            />
          </div>
          <p id={countId} role="status" className="sr-only">
            {!isPending && (rows.length === 1 ? "1 person shown" : `${rows.length} people shown`)}
          </p>
<<<<<<< HEAD
          {rows.length === 0 ? (
            <EmptyState
              title={query.trim() ? "No one matches that search" : "No one here"}
              action={query.trim() && <Button onClick={() => {
                setQuery("");
                document.getElementById(searchId)?.focus();
              }}>Clear search</Button>}
            >
              {query.trim() ? "Check the spelling, or clear the search to see this group." : "Try a different filter."}
=======
          {isPending ? (
            <LoadingState layout="table" label="Loading your team" />
          ) : rows.length === 0 ? (
            <EmptyState title={query.trim() ? "No one matches that search" : "No one here"}>
              {query.trim() ? "Check the spelling, or clear the search to see everyone." : "Try a different filter."}
>>>>>>> ui/96-route-loaders
            </EmptyState>
          ) : (
            <Table caption="Employees" columns={COLUMNS} rows={rows} rowKey={(r) => r.id} marked={needsSetup} />
          )}
          {filter === "former" && rows.length > 0 && (
            <p className="text-note m-0">Former employees keep read-only access to their paystubs and tax forms.</p>
          )}
        </div>
      )}
    </div>
  );
}
