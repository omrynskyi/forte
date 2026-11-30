"use client";
/**
 * Tab 2 of History and audit: the audit trail (GET /api/audit, AUD-1). Admins see the whole
 * company; the API narrows a Payroll Manager to their own actions, so nothing here filters by actor.
 * Entries that carry before/after data expand into a field-by-field comparison.
 */
import { Fragment, useId, useState } from "react";

import { EmptyState, ErrorState, LoadingState, Select, cx } from "@/components/ui";
import { $api } from "@/lib/api/client";

import {
  actorName,
  actorRoleLabel,
  AUDIT_LIMIT,
  diffRows,
  ENTITY_FILTERS,
  entityFilterLabel,
  entityTypeParam,
  formatAuditTime,
  hasDetail,
  visibleRows,
  type AuditEntry,
} from "./helpers";

const TH = "border-b-2 border-ink px-3 pb-3 text-left text-xs font-normal uppercase tracking-[0.12em] text-ink-muted";

export function AuditTab({ ownOnly }: { ownOnly: boolean }) {
  const [entity, setEntity] = useState("");
  const query = $api.useQuery("get", "/api/audit", { params: { query: { entity_type: entityTypeParam(entity) } } });
  const filterOptions = ENTITY_FILTERS.map((f) => ({ value: f.value, label: f.label }));

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="text-heading m-0">Audit log</h2>
          <p className="m-0 text-base text-ink-soft">
            {ownOnly
              ? "Every change you made to pay, bank details and approvals, and when."
              : "Every change to pay, bank details and approvals, with who made it and when."}
          </p>
        </div>
        <Select
          label="Show changes to"
          value={entity}
          onChange={(e) => setEntity(e.target.value)}
          options={filterOptions}
          className="w-full sm:w-60"
        />
      </div>

      {query.isPending ? (
        <LoadingState label="Loading the audit log" />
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
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] border-collapse">
        <caption className="sr-only">Audit log, newest first</caption>
        <thead>
          <tr>
            <th scope="col" className={TH}>
              When
            </th>
            <th scope="col" className={TH}>
              Who
            </th>
            <th scope="col" className={TH}>
              What changed
            </th>
            <th scope="col" className={cx(TH, "text-right")}>
              Details
            </th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <AuditRow key={entry.id} entry={entry} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

const CELL = "border-b border-line px-3 py-4 align-top text-base text-ink";

function AuditRow({ entry }: { entry: AuditEntry }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const when = formatAuditTime(entry.created_at);
  const role = actorRoleLabel(entry);
  const expandable = hasDetail(entry);

  return (
    <Fragment>
      <tr>
        <td className={cx(CELL, "whitespace-nowrap")}>
          <div className="text-note text-ink-muted">{when.date}</div>
          <div className="text-note text-ink-muted">{when.time}</div>
        </td>
        <td className={CELL}>
          <strong>{actorName(entry)}</strong>
          {role && <div className="text-note text-ink-muted">{role}</div>}
        </td>
        <td className={CELL}>{entry.summary}</td>
        <td className={cx(CELL, "text-right")}>
          {expandable && (
            <button
              type="button"
              aria-expanded={open}
              aria-controls={panelId}
              onClick={() => setOpen((v) => !v)}
              className="inline-flex min-h-9 items-center gap-1 whitespace-nowrap rounded-full px-3 text-sm font-semibold underline underline-offset-3 hover:decoration-2"
            >
              {open ? "Hide changes" : "Show changes"}
              <span className="sr-only"> for “{entry.summary}”</span>
            </button>
          )}
        </td>
      </tr>
      {expandable && open && (
        <tr id={panelId}>
          <td colSpan={4} className="border-b border-line bg-paper-alt px-3 py-4">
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
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[480px] border-collapse text-sm">
        <caption className="sr-only">What changed, before and after</caption>
        <thead>
          <tr>
            <th scope="col" className="px-3 pb-2 text-left text-xs font-normal uppercase tracking-[0.12em] text-ink-muted">
              Field
            </th>
            <th scope="col" className="px-3 pb-2 text-left text-xs font-normal uppercase tracking-[0.12em] text-ink-muted">
              Before
            </th>
            <th scope="col" className="px-3 pb-2 text-left text-xs font-normal uppercase tracking-[0.12em] text-ink-muted">
              After
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-t border-line">
              <th scope="row" className="px-3 py-2 text-left font-semibold text-ink">
                {r.label}
              </th>
              <td className="num px-3 py-2 text-ink-soft">{r.before ?? "—"}</td>
              <td className="num px-3 py-2 font-semibold text-ink">{r.after ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
