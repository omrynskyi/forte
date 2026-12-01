"use client";
/**
 * Tab 2 of History: the audit trail (GET /api/audit, AUD-1). Admins see the whole
 * company; the API narrows a Payroll Manager to their own actions, so nothing here filters by actor.
 * Entries that carry before/after data expand into a field-by-field comparison.
 */
import { Fragment, useId, useState } from "react";

import { EmptyState, ErrorState, LoadingState, Person, Select, TABLE, cx } from "@/components/ui";
import { $api } from "@/lib/api/client";

import {
  actorName,
  actorRoleLabel,
  AUDIT_LIMIT,
  auditDay,
  diffRows,
  ENTITY_FILTERS,
  entityFilterLabel,
  entityTypeParam,
  formatAuditTime,
  hasDetail,
  visibleRows,
  type AuditEntry,
} from "./helpers";

export function AuditTab({ ownOnly }: { ownOnly: boolean }) {
  const [entity, setEntity] = useState("");
  const query = $api.useQuery("get", "/api/audit", { params: { query: { entity_type: entityTypeParam(entity) } } });
  const filterOptions = ENTITY_FILTERS.map((f) => ({ value: f.value, label: f.label }));

  return (
    <section aria-label="Audit log" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="m-0 text-sm text-ink-soft">
          {ownOnly ? "The changes you made, newest first." : "Every change, with who made it, newest first."}
        </p>
        <Select
          label="Show changes to"
          hideLabel
          value={entity}
          onChange={(e) => setEntity(e.target.value)}
          options={filterOptions}
          className="w-full sm:w-56"
        />
      </div>

      {query.isPending ? (
        <LoadingState layout="table" label="Loading the audit log" />
      ) : query.error || !query.data ? (
        <ErrorState error={query.error} title="We couldn't load the audit log" onRetry={() => void query.refetch()} />
      ) : query.data.length === 0 ? (
        <EmptyState title={entity ? `No changes to ${entityFilterLabel(entity).toLowerCase()} yet` : "Nothing in the log yet"}>
          {entity ? "Try a different filter." : ownOnly ? "Changes you make will show up here." : "Changes to pay, bank details and approvals will show up here."}
        </EmptyState>
      ) : (
        <>
          <AuditTable entries={query.data} />
          {query.data.length >= AUDIT_LIMIT && (
            <p className="text-note m-0">
              Showing the {query.data.length} most recent entries.
              {entity ? "" : " Filter by type to narrow them down."}
            </p>
          )}
        </>
      )}
    </section>
  );
}

function AuditTable({ entries }: { entries: AuditEntry[] }) {
  // Group by Pacific calendar day, newest first (the API already sorts).
  const groups: Array<{ day: string; items: AuditEntry[] }> = [];
  for (const e of entries) {
    const day = auditDay(e.created_at);
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.items.push(e);
    else groups.push({ day, items: [e] });
  }
  return (
    <div className={TABLE.wrap}>
      <table className={TABLE.table} style={{ minWidth: 640 }}>
        <caption className="sr-only">Audit log, newest first</caption>
        <thead>
          <tr>
            <th scope="col" className={cx(TABLE.th, "w-28")}>
              Time
            </th>
            <th scope="col" className={TABLE.th}>
              Who
            </th>
            <th scope="col" className={TABLE.th}>
              What happened
            </th>
            <th scope="col" className={cx(TABLE.th, "text-right")}>
              <span className="sr-only">Details</span>
            </th>
          </tr>
        </thead>
        {groups.map((g) => (
          <tbody key={g.day}>
            <tr>
              <th scope="rowgroup" colSpan={4} className="border-b border-line bg-paper px-4 pt-5 pb-2 text-left text-[13px] font-medium text-ink-muted">
                {g.day}
              </th>
            </tr>
            {g.items.map((entry) => (
              <AuditRow key={entry.id} entry={entry} />
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

function AuditRow({ entry }: { entry: AuditEntry }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const when = formatAuditTime(entry.created_at);
  const role = actorRoleLabel(entry);
  const expandable = hasDetail(entry);

  return (
    <Fragment>
      <tr>
        <td className={cx(TABLE.td, "whitespace-nowrap font-mono text-[13px] text-ink-muted")}>
          <time dateTime={entry.created_at} title={`${when.date}, ${when.time}`}>
            {when.time.replace(" PT", "")}
          </time>
        </td>
        <td className={TABLE.td}>
          <Person name={actorName(entry)} detail={role ?? undefined} strong={false} />
        </td>
        <td className={cx(TABLE.td, "font-medium")}>{entry.summary}</td>
        <td className={cx(TABLE.td, "text-right")}>
          {expandable && (
            <button
              type="button"
              aria-expanded={open}
              aria-controls={panelId}
              onClick={() => setOpen((v) => !v)}
              className="inline-flex min-h-9 items-center whitespace-nowrap text-sm font-medium text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink"
            >
              {open ? "Hide changes" : "Show changes"}
              <span className="sr-only"> for “{entry.summary}”</span>
            </button>
          )}
        </td>
      </tr>
      {expandable && open && (
        <tr id={panelId}>
          <td colSpan={4} className="border-b border-line bg-paper-alt px-4 py-4">
            <ChangeDetail entry={entry} />
          </td>
        </tr>
      )}
    </Fragment>
  );
}

/** Before / after, one row per field. Unchanged fields are hidden unless nothing changed. */
function ChangeDetail({ entry }: { entry: AuditEntry }) {
  const rows = visibleRows(diffRows(entry.before, entry.after));
  const head = "px-3 pb-2 text-left text-[13px] font-medium text-ink-muted";
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[480px] border-collapse text-sm">
        <caption className="sr-only">What changed, before and after</caption>
        <thead>
          <tr>
            <th scope="col" className={head}>
              Field
            </th>
            <th scope="col" className={head}>
              Before
            </th>
            <th scope="col" className={head}>
              After
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-t border-line">
              <th scope="row" className="px-3 py-2 text-left font-medium text-ink">
                {r.label}
              </th>
              <td className="num px-3 py-2 text-ink-soft">{r.before ?? "None"}</td>
              <td className="num px-3 py-2 font-medium text-ink">{r.after ?? "None"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
