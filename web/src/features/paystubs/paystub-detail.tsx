"use client";

// D-05: Paystub (v2 canvas "Paystub preview"). The signature screen: someone should be able to
// explain their net pay from here. Order (EP3): take-home first and big, the one-sentence summary,
// where it was sent, the line-by-line breakdown with the plain-language reason under each line,
// corrections, then Download PDF and the standard paystub (with the employer/employee details) last.
// The API has no year-to-date totals (PAY-4 is cut, D3), so the standard table is "this pay" only.
import Link from "next/link";
import { useParams } from "next/navigation";
import { useId, useState } from "react";
import type { ReactNode } from "react";

import { Banner, Button, ErrorState, LINK, LoadingState, Money, Tag } from "@/components/ui";
import { $api } from "@/lib/api/client";
import { formatCents, formatHours } from "@/lib/money";

import { scheduleDay, scheduleRange } from "../schedule/dates";
import { formatPayDay, formatShortDay } from "../home/dates";
import { PaystubPdfButton } from "./pdf-button";
import {
  correctionHref,
  correctionReasonLabel,
  correctionStatusLabel,
  depositSentence,
  formatPeriod,
  runTypeLabel,
  standardRows,
} from "./paystub-logic";
import type { CorrectionBrief, Detail, Line } from "./paystub-logic";

function BackLink() {
  return (
    <Link
      href="/me/paystubs"
      className="-ml-1 inline-flex min-h-11 items-center gap-1 self-start text-sm font-medium text-ink-muted hover:text-ink"
    >
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M15 6l-6 6 6 6" />
      </svg>
      Paystubs
    </Link>
  );
}

function Kv({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="text-note flex items-baseline justify-between gap-4">
      <dt>{label}</dt>
      <dd className="m-0 text-right text-ink">{children}</dd>
    </div>
  );
}

function PartiesBlock({ d }: { d: Detail }) {
  const period = formatPeriod(d.period_start, d.period_end, true);
  return (
    <dl className="m-0 flex flex-col gap-1.5 rounded-md bg-paper-alt p-4">
      <Kv label="Employer">
        {d.employer_name}
        <br />
        {d.employer_address}
      </Kv>
      <Kv label="Employee">{d.employee_name}</Kv>
      <Kv label="Employee ID">{d.employee_number}</Kv>
      {d.ssn_last4 && <Kv label="Social Security">Ending {d.ssn_last4}</Kv>}
      {period && <Kv label="Pay period">{period}</Kv>}
      <Kv label="Pay date">{formatPayDay(d.pay_date)}</Kv>
      <Kv label="Type of pay">{runTypeLabel(d.run_type)}</Kv>
    </dl>
  );
}

function LineRow({ line, minus }: { line: Line; minus?: boolean }) {
  return (
    <li className="flex items-baseline justify-between gap-4 border-b border-line py-3">
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="font-medium">{line.label}</span>
        <span className="text-note">{line.explanation}</span>
      </span>
      <span className={minus ? "num shrink-0 text-ink-soft" : "num shrink-0"}>
        {/* Never "−$0.00" (B5). */}
        {minus && line.amount_cents !== 0 && (
          <>
            <span aria-hidden="true">−</span>
            <span className="sr-only">minus </span>
          </>
        )}
        <Money cents={line.amount_cents} />
      </span>
    </li>
  );
}

function Breakdown({ d }: { d: Detail }) {
  return (
    <section aria-labelledby="where-it-went" className="flex flex-col rounded-lg border border-line bg-card px-5 pt-4 pb-5">
      <h2 id="where-it-went" className="text-subtitle m-0 pb-1">
        Where it went
      </h2>
      <ul className="m-0 flex list-none flex-col p-0">
        {d.earnings.map((line) => (
          <LineRow key={line.code} line={line} />
        ))}
        {d.taxes.map((line) => (
          <LineRow key={line.code} line={line} minus />
        ))}
      </ul>
      <div className="text-note flex items-baseline justify-between gap-4 py-3">
        <span>Total taken out</span>
        <span className="num">
          {d.employee_taxes_cents !== 0 && (
            <>
              <span aria-hidden="true">−</span>
              <span className="sr-only">minus </span>
            </>
          )}
          <Money cents={d.employee_taxes_cents} />
        </span>
      </div>
      <div className="text-total flex items-baseline justify-between gap-4 border-t border-ink pt-4">
        <span>You take home</span>
        <Money cents={d.net_cents} />
      </div>
    </section>
  );
}

function CorrectionRow({ c, originalDate }: { c: CorrectionBrief; originalDate: string }) {
  const href = correctionHref(c);
  return (
    <li className="flex flex-col gap-1 border-b border-line py-3">
      <span className="flex items-baseline justify-between gap-4">
        <span className="font-medium">
          {correctionReasonLabel(c.reason)}: {formatHours(c.missed_minutes)} hours
        </span>
        <Money cents={c.gross_cents} />
      </span>
      <p className="text-note m-0">{formatShortDay(originalDate)} paycheck → additional payment · {correctionStatusLabel(c.status)}</p>
      {href && (
        <Link href={href} className={`${LINK} inline-flex min-h-11 items-center self-start`}>
          See the correction paystub
        </Link>
      )}
    </li>
  );
}

function CorrectionStatus({ d }: { d: Detail }) {
  if (!d.corrects_item_id && d.corrections.length === 0) return null;
  return (
    <section aria-labelledby="correction-status" className="flex flex-col gap-2 rounded-lg border border-line bg-card p-5">
      <h2 id="correction-status" className="text-subtitle m-0">
        Correction status
      </h2>
      {d.corrects_item_id && (
        <>
          <p className="text-note m-0">Earlier paycheck → <Money cents={d.gross_cents} /> additional pay → {d.is_preview ? "Scheduled" : "Paid"} {formatPayDay(d.pay_date)}</p>
          <Link href={`/me/paystubs/${d.corrects_item_id}`} className={`${LINK} inline-flex min-h-11 items-center self-start`}>
            See the original paystub
          </Link>
        </>
      )}
      {d.corrections.length > 0 && (
        <>
          <p className="m-0 text-[15px] text-ink-soft">
            {d.corrections.length === 1 ? "A correction was opened for this paycheck." : "Corrections were opened for this paycheck."}
          </p>
          <ul className="m-0 flex list-none flex-col p-0">
            {d.corrections.map((c) => (
              <CorrectionRow key={c.id} c={c} originalDate={d.pay_date} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function StandardPaystub({ d }: { d: Detail }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const rows = standardRows(d);
  const period = formatPeriod(d.period_start, d.period_end);
  return (
    <section className="flex flex-col gap-3">
      <Button
        variant="quiet"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className="self-start px-0"
      >
        {open ? "Hide the standard paystub" : "Show the standard paystub"}
      </Button>
      <div id={panelId} hidden={!open}>
        {open && (
          <div className="flex flex-col gap-4">
            <PartiesBlock d={d} />
            <table className="w-full border-collapse">
              <caption className="text-note pb-2 text-left">
                Standard paystub{period ? `, ${period}` : ""}
              </caption>
              <thead>
                <tr>
                  <th scope="col" className="border-b border-line pb-2 text-left text-[13px] font-medium text-ink-muted">
                    Description
                  </th>
                  <th scope="col" className="border-b border-line pb-2 text-right text-[13px] font-medium text-ink-muted">
                    Current
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key}>
                    <th scope="row" className="border-b border-line py-3 text-left text-base font-normal">
                      {r.label}
                    </th>
                    <td className="num border-b border-line py-3 text-right">
                      {r.kind === "tax" && r.cents !== 0 ? `-${formatCents(r.cents)}` : formatCents(r.cents)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" className="text-total border-t border-ink pt-3 text-left">
                    Net pay
                  </th>
                  <td className="num text-total border-t border-ink pt-3 text-right">{formatCents(d.net_cents)}</td>
                </tr>
              </tfoot>
            </table>
            <p className="text-note m-0">Year-to-date totals are not shown in this demo.</p>
          </div>
        )}
      </div>
    </section>
  );
}

function PaystubBody({ d }: { d: Detail }) {
  const shortDate = formatShortDay(d.pay_date);
  // EF1: a final paycheck with nothing owed gets one sentence, not a table of zeros.
  const nothingOwed = d.gross_cents === 0 && d.net_cents === 0;
  return (
    <div className="flex flex-col gap-6 px-5 pt-5 pb-7">
      <div className="flex min-h-12 items-center justify-between gap-3">
        <BackLink />
        <span className="flex flex-wrap justify-end gap-1.5">
          {d.is_preview && <Tag tone="quiet">Preview, not final</Tag>}
          {d.run_type !== "regular" && <Tag>{runTypeLabel(d.run_type)}</Tag>}
        </span>
      </div>

      <div className="flex flex-col gap-1">
        <p className="text-note m-0">Payday {formatPayDay(d.pay_date)}</p>
        <h1 className="text-title m-0 text-[28px]">Pay for {shortDate}</h1>
      </div>

      {d.is_preview && <Banner tone="preview">This is a preview. It becomes final once payroll is paid.</Banner>}

      <section aria-label="In short" className="flex flex-col gap-2 rounded-lg border border-line bg-card p-5">
        <span className="text-note">You take home</span>
        <Money cents={d.net_cents} className="text-figure-xl" />
        <p className="m-0 text-[15px] text-ink-soft">{nothingOwed ? "Nothing more was owed on this paycheck." : d.headline}</p>
        {d.memo && <p className="text-note m-0">Note from payroll: {d.memo}</p>}
        <p className="text-note m-0 border-t border-line pt-3">{depositSentence(d)}</p>
      </section>

      <dl className="m-0 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm" aria-label="Payroll schedule">
        {d.period_start && d.period_end && <div className="flex flex-wrap items-baseline gap-1.5"><dt className="text-ink-muted">Work period</dt><dd className="m-0 text-ink">{scheduleRange(d.period_start, d.period_end)}</dd></div>}
        <div className="flex flex-wrap items-baseline gap-1.5"><dt className="text-ink-muted">Pay date</dt><dd className="m-0 text-ink">{scheduleDay(d.pay_date)}</dd></div>
      </dl>

      {!nothingOwed && <Breakdown d={d} />}

      <CorrectionStatus d={d} />

      <div className="flex flex-col gap-2">
        <PaystubPdfButton paystub={d} />
        <StandardPaystub d={d} />
      </div>
    </div>
  );
}

export function PaystubDetail() {
  const { itemId } = useParams<{ itemId: string }>();
  const stub = $api.useQuery("get", "/api/me/paystubs/{item_id}", { params: { path: { item_id: itemId } } });

  if (stub.isPending) return <LoadingState layout="detail" className="px-5 pt-6" label="Loading your paystub" />;
  if (stub.isError) {
    return (
      <div className="flex flex-col gap-4 p-5">
        <BackLink />
        <ErrorState error={stub.error} onRetry={() => stub.refetch()} title="We couldn't load this paystub" level={1} />
      </div>
    );
  }
  return <PaystubBody d={stub.data} />;
}
