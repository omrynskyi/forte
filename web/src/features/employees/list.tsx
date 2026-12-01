"use client";

// C-05: Employees (v2 canvas "Employees"). Title + a one-line count, "Add employee" in the header
// (the form opens on demand instead of filling half the page, E5), a filter and a search box, then
// one table. Status and readiness are one column: "Needs setup" is the loud tag, "Ready" the quiet
// one (E4, G6). Search is client-side: the list is one small company, so filtering is instant.
import Link from "next/link";
import { useId, useMemo, useState } from "react";

import { Button, EmptyState, ErrorState, Skeleton, PageHeader, Person, Segmented, Table, Tag, TextField } from "@/components/ui";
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
    width: "36%",
    placeholder: (
      <span className="flex h-10 items-center gap-3">
        <Skeleton className="size-9 shrink-0 rounded-full! bg-mark/35!" />
        <span className="grid flex-1 gap-2">
          <Skeleton className="h-3 w-28 max-w-full bg-mark/45!" />
          <Skeleton className="h-2.5 w-16 bg-mark/25!" />
        </span>
      </span>
    ),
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
  { key: "pay", header: "Pay", width: "25%", placeholder: <Skeleton className="h-3 w-20 bg-mark/35!" />, cell: (r) => <span className="num">{formatPay(r.pay_type, r.pay_amount_cents)}</span> },
  { key: "status", header: "Payroll", width: "27%", placeholder: <Skeleton className="h-6 w-16 rounded-full! bg-mark/35!" />, cell: (r) => <StatusCell r={r} /> },
  {
    key: "open",
    header: "Open",
    width: "12%",
    placeholder: <Skeleton className="ml-auto h-3 w-8 bg-mark/35!" />,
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
        lead={lead ?? (isPending && <span aria-hidden className="block h-[1lh]" />)}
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
            {isPending ? "Loading your team…" : (rows.length === 1 ? "1 person shown" : `${rows.length} people shown`)}
          </p>
          {!isPending && rows.length === 0 ? (
            <EmptyState
              title={query.trim() ? "No one matches that search" : "No one here"}
              action={query.trim() && <Button onClick={() => {
                setQuery("");
                document.getElementById(searchId)?.focus();
              }}>Clear search</Button>}
            >
              {query.trim() ? "Check the spelling, or clear the search to see this group." : "Try a different filter."}
            </EmptyState>
          ) : (
            <Table loadingRows={isPending ? 5 : 0} caption="Employees" columns={COLUMNS} rows={rows} rowKey={(r) => r.id} marked={needsSetup} />
          )}
          {filter === "former" && rows.length > 0 && (
            <p className="text-note m-0">Former employees keep read-only access to their paystubs and tax forms.</p>
          )}
        </div>
      )}
    </div>
  );
}
