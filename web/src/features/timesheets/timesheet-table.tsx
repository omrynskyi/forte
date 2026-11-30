"use client";
/**
 * One row per hourly employee (C-07, v2 canvas "Approve timesheets"): week totals, total hours,
 * rate, a status tag and the actions. Statuses are tags and only actions are buttons (T1). Each row
 * expands to the daily hours; only rows waiting for a decision that have hours start open (T2).
 * An approved row gets a quiet "Send back" instead of a full button (T3). On a phone the action
 * column stays pinned to the right edge so Approve is always reachable (T7). Locked periods render
 * no actions at all.
 */
import { useState } from "react";

import { Avatar, Button, TABLE, Tag, cx } from "@/components/ui";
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

const HEADER = TABLE.th;
const CELL = TABLE.td;
/** The action column sticks to the right edge when the table scrolls sideways on a phone. */
const PINNED = "sticky right-0 bg-card shadow-[-1px_0_0_var(--line)]";

function hours(minutes: number): string {
  return formatHours(minutes);
}

/** Waiting for a decision is the loud one; settled is outlined; locked is quiet (G6). */
function statusTone(sheet: Timesheet, locked: boolean): "solid" | "outline" | "quiet" {
  if (locked) return sheet.status === "open" || sheet.status === "rejected" ? "outline" : "quiet";
  if (sheet.status === "open") return "solid";
  return sheet.status === "rejected" ? "outline" : "quiet";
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
    <div className={TABLE.wrap}>
      <table className={cx(TABLE.table, "min-w-[760px]")}>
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
              <th scope="col" className={cx(HEADER, PINNED, "bg-paper-alt")}>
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
            <td className={TABLE.foot}>Total hours</td>
            {weeks.map((w) => (
              <td key={w[0]} className={cx(TABLE.foot, "num text-right font-normal")}>
                {hours(sheets.reduce((sum, s) => sum + totalForDays(minutesByDate(s.entries), w), 0))}
              </td>
            ))}
            <td className={cx(TABLE.foot, "num text-right")}>{hours(sumMinutes(sheets))}</td>
            <td colSpan={columns - weeks.length - 2} className={TABLE.foot} />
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
  const [open, setOpen] = useState(() => !locked && needsDecision(sheet) && sheet.total_minutes > 0);
  const byDate = minutesByDate(sheet.entries);
  const detailId = `days-${sheet.id}`;
  const name = firstName(sheet.employee_name);

  return (
    <tbody>
      <tr>
        <td className={CELL}>
          <div className="flex items-center gap-3">
            <Avatar name={sheet.employee_name} />
            <span className="flex flex-col items-start">
            <span className="font-medium">{sheet.employee_name}</span>
            <button
              type="button"
              aria-expanded={open}
              aria-controls={detailId}
              onClick={() => setOpen((v) => !v)}
              className="text-[13px] text-ink-muted underline decoration-line-strong underline-offset-4 hover:text-ink hover:decoration-ink"
            >
              {open ? "Hide days" : "Show days"}
              <span className="sr-only"> for {sheet.employee_name}</span>
            </button>
            </span>
          </div>
        </td>
        {weeks.map((w) => (
          <td key={w[0]} className={cx(CELL, "num text-right text-ink-soft")}>
            {hours(totalForDays(byDate, w))}
          </td>
        ))}
        <td className={cx(CELL, "num text-right font-medium")}>{hours(sheet.total_minutes)}</td>
        <td className={cx(CELL, "num whitespace-nowrap text-right text-ink-soft")}>
          {sheet.rate_cents === null ? "No rate" : `${formatCents(sheet.rate_cents)}/hr`}
        </td>
        <td className={CELL}>
          <Tag tone={statusTone(sheet, locked)}>{statusLabel(sheet, locked)}</Tag>
        </td>
        {!locked && (
          <td className={cx(CELL, PINNED)}>
            <div className="flex items-center justify-end gap-2">
              {canApprove(sheet, locked) && (
                <Button loading={busy} variant="primary" size="sm" disabled={anyBusy} onClick={() => onApprove(sheet)}>
                  Approve
                  <span className="sr-only"> {name}&apos;s hours</span>
                </Button>
              )}
              {canReject(sheet, locked) && (
                <Button
                  size="sm"
                  variant={sheet.status === "approved" ? "quiet" : "secondary"}
                  disabled={anyBusy}
                  onClick={() => onReject(sheet)}
                >
                  Send back
                  <span className="sr-only"> {name}&apos;s hours</span>
                </Button>
              )}
            </div>
          </td>
        )}
      </tr>
      <tr id={detailId} hidden={!open}>
        <td colSpan={columns} className="border-b border-line bg-paper-alt px-4 py-4">
          <DailyHours days={days} byDate={byDate} />
          <ReviewNote sheet={sheet} />
        </td>
      </tr>
    </tbody>
  );
}

function DailyHours({ days, byDate }: { days: string[]; byDate: ReadonlyMap<string, number> }) {
  return (
    <div className="grid max-w-xl gap-3">
      {splitWeeks(days).map((week) => (
        <section key={week[0]} className="rounded-sm border border-line bg-card px-3 py-2">
          <h3 className="m-0 mb-2 flex justify-between text-sm font-medium">
            <span>{weekLabel(week)}</span>
            <span className="num">{hours(totalForDays(byDate, week))} h</span>
          </h3>
          <ul className="m-0 grid list-none grid-cols-7 gap-1 p-0">
            {week.map((d) => {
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
                  <span className="num text-[15px] font-medium text-ink">
                    <span className="sr-only">{longDay(d)}: </span>
                    {minutes > 0 ? hours(minutes) : <span aria-label="no hours">–</span>}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

function ReviewNote({ sheet }: { sheet: Timesheet }) {
  if (!sheet.review_note) return null;
  const verb = sheet.status === "rejected" ? "Sent back" : "Note";
  return (
    <p className="m-0 mt-4 text-sm text-ink-soft">
      <span className="font-medium text-ink">{verb}</span>
      {sheet.reviewed_by_name ? ` by ${sheet.reviewed_by_name}` : ""}: {sheet.review_note}
    </p>
  );
}
