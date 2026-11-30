"use client";
/**
 * One row per hourly employee (C-07, design: Mgr-Timesheets): week totals, total hours, rate,
 * status and the Approve / Reject actions. Each row expands to the daily hours (and the review
 * note, if there is one). Rows waiting for a decision start expanded so a manager sees the days
 * they are approving. Locked periods render no actions at all.
 */
import { useState } from "react";

import { Button, StatusPill, cx } from "@/components/ui";
import { formatCents, formatHours } from "@/lib/money";

import { firstName } from "../corrections/helpers";
import {
  canApprove,
  canReject,
  daysInRange,
  longDay,
  minutesByDate,
  needsDecision,
  shortDate,
  splitWeeks,
  statusLabel,
  sumMinutes,
  totalForDays,
  weekLabel,
  weekdayLabel,
  type PayPeriod,
  type Timesheet,
} from "./helpers";

const HEADER =
  "border-b-2 border-ink px-3 pb-3 text-left text-xs font-normal uppercase tracking-[0.12em] text-ink-muted";
const CELL = "border-b border-line px-3 py-4 align-middle text-base";

function hours(minutes: number): string {
  return formatHours(minutes);
}

export function TimesheetTable({
  period,
  sheets,
  locked,
  busyId,
  onApprove,
  onReject,
}: {
  period: PayPeriod;
  sheets: Timesheet[];
  locked: boolean;
  /** The sheet an approval is in flight for. */
  busyId: string | null;
  onApprove: (sheet: Timesheet) => void;
  onReject: (sheet: Timesheet) => void;
}) {
  const days = daysInRange(period.start_date, period.end_date);
  const weeks = splitWeeks(days);
  const columns = 4 + weeks.length + (locked ? 0 : 1);

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[820px] border-collapse">
        <caption className="sr-only">Hours for each hourly employee in this pay period</caption>
        <thead>
          <tr>
            <th scope="col" className={HEADER}>
              Employee
            </th>
            {weeks.map((w) => (
              <th key={w[0]} scope="col" className={cx(HEADER, "text-right")}>
                {weekLabel(w)}
              </th>
            ))}
            <th scope="col" className={cx(HEADER, "text-right")}>
              Total
            </th>
            <th scope="col" className={cx(HEADER, "text-right")}>
              Rate
            </th>
            <th scope="col" className={HEADER}>
              Status
            </th>
            {!locked && (
              <th scope="col" className={HEADER}>
                <span className="sr-only">Actions</span>
              </th>
            )}
          </tr>
        </thead>
        {sheets.map((sheet) => (
          <SheetRows
            key={sheet.id}
            sheet={sheet}
            days={days}
            weeks={weeks}
            locked={locked}
            columns={columns}
            busy={busyId === sheet.id}
            anyBusy={busyId !== null}
            onApprove={onApprove}
            onReject={onReject}
          />
        ))}
        <tfoot>
          <tr>
            <td className="text-total border-t-2 border-ink px-3 py-4 font-semibold">Total hours</td>
            {weeks.map((w) => (
              <td key={w[0]} className="text-total num border-t-2 border-ink px-3 py-4 text-right">
                {hours(sheets.reduce((sum, s) => sum + totalForDays(minutesByDate(s.entries), w), 0))}
              </td>
            ))}
            <td className="text-total num border-t-2 border-ink px-3 py-4 text-right">{hours(sumMinutes(sheets))}</td>
            <td colSpan={columns - weeks.length - 2} className="border-t-2 border-ink" />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function SheetRows({
  sheet,
  days,
  weeks,
  locked,
  columns,
  busy,
  anyBusy,
  onApprove,
  onReject,
}: {
  sheet: Timesheet;
  days: string[];
  weeks: string[][];
  locked: boolean;
  columns: number;
  busy: boolean;
  anyBusy: boolean;
  onApprove: (sheet: Timesheet) => void;
  onReject: (sheet: Timesheet) => void;
}) {
  const [open, setOpen] = useState(() => !locked && needsDecision(sheet));
  const byDate = minutesByDate(sheet.entries);
  const detailId = `days-${sheet.id}`;
  const name = firstName(sheet.employee_name);

  return (
    <tbody>
      <tr>
        <td className={CELL}>
          <div className="flex flex-col items-start gap-1">
            <strong>{sheet.employee_name}</strong>
            <button
              type="button"
              aria-expanded={open}
              aria-controls={detailId}
              onClick={() => setOpen((v) => !v)}
              className="text-sm text-ink-soft underline underline-offset-3 hover:decoration-2"
            >
              {open ? "Hide days" : "Show days"}
              <span className="sr-only"> for {sheet.employee_name}</span>
            </button>
          </div>
        </td>
        {weeks.map((w) => (
          <td key={w[0]} className={cx(CELL, "num text-right text-ink-soft")}>
            {hours(totalForDays(byDate, w))}
          </td>
        ))}
        <td className={cx(CELL, "num text-right")}>
          <strong>{hours(sheet.total_minutes)}</strong>
        </td>
        <td className={cx(CELL, "num whitespace-nowrap text-right text-ink-soft")}>
          {sheet.rate_cents === null ? "No rate" : `${formatCents(sheet.rate_cents)}/hr`}
        </td>
        <td className={CELL}>
          <StatusPill current={!locked && needsDecision(sheet)}>{statusLabel(sheet, locked)}</StatusPill>
        </td>
        {!locked && (
          <td className={CELL}>
            <div className="flex items-center justify-end gap-2">
              {canApprove(sheet, locked) && (
                <Button variant="primary" size="sm" disabled={anyBusy} onClick={() => onApprove(sheet)}>
                  {busy ? "Approving…" : "Approve"}
                  <span className="sr-only"> {name}&apos;s hours</span>
                </Button>
              )}
              {canReject(sheet, locked) && (
                <Button size="sm" disabled={anyBusy} onClick={() => onReject(sheet)}>
                  Reject
                  <span className="sr-only"> {name}&apos;s hours</span>
                </Button>
              )}
            </div>
          </td>
        )}
      </tr>
      <tr id={detailId} hidden={!open}>
        <td colSpan={columns} className="border-b border-line bg-paper-alt px-3 py-4">
          <DailyHours days={days} byDate={byDate} />
          <ReviewNote sheet={sheet} />
        </td>
      </tr>
    </tbody>
  );
}

function DailyHours({ days, byDate }: { days: string[]; byDate: ReadonlyMap<string, number> }) {
  return (
    <ul className="m-0 grid list-none grid-cols-7 gap-x-2 gap-y-3 p-0 sm:grid-cols-[repeat(14,minmax(0,1fr))]">
      {days.map((d) => {
        const minutes = byDate.get(d) ?? 0;
        const weekend = weekdayLabel(d) === "Sat" || weekdayLabel(d) === "Sun";
        return (
          <li key={d} className="flex flex-col items-center gap-0.5 text-center">
            <span aria-hidden className={cx("text-xs", weekend ? "text-ink-muted" : "text-ink-soft")}>
              {weekdayLabel(d)}
            </span>
            <span aria-hidden className="text-xs text-ink-muted">
              {shortDate(d)}
            </span>
            <span className="num text-base text-ink">
              <span className="sr-only">{longDay(d)}: </span>
              {minutes > 0 ? hours(minutes) : <span aria-label="no hours">–</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function ReviewNote({ sheet }: { sheet: Timesheet }) {
  if (!sheet.review_note) return null;
  const verb = sheet.status === "rejected" ? "Sent back" : "Note";
  return (
    <p className="m-0 mt-4 text-sm text-ink-soft">
      <strong className="text-ink">{verb}</strong>
      {sheet.reviewed_by_name ? ` by ${sheet.reviewed_by_name}` : ""}: {sheet.review_note}
    </p>
  );
}
