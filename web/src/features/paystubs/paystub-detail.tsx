"use client";

// D-05: Emp-Paystub (docs/design/screens/Emp-Paystub.dc.html). The signature screen: someone should
// be able to explain their net pay from here. Order: headline sentence, line-by-line breakdown with
// the plain-language reason under each line, take-home total, where it was sent, corrections, the
// standard-paystub table (opt-in), PDF button (D-06 owns the button).
// The API has no year-to-date totals (PAY-4 is cut, D3), so the standard table is "this pay" only.
import Link from "next/link";
import { useParams } from "next/navigation";
import { useId, useState } from "react";
import type { ReactNode } from "react";

import { Banner, Button, ErrorState, LoadingState, Money, StatusPill } from "@/components/ui";
import { $api } from "@/lib/api/client";
import { formatCents, formatHours } from "@/lib/money";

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
      className="-ml-1 inline-flex min-h-11 items-center gap-1 self-start text-sm font-bold"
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
    <dl className="m-0 flex flex-col gap-1.5 border-y border-line py-4">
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
        <span className="font-semibold">{line.label}</span>
        <span className="text-note">{line.explanation}</span>
      </span>
      <span className="num shrink-0">
        {minus && (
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
    <section aria-labelledby="where-it-went" className="flex flex-col">
      <h2 id="where-it-went" className="font-display m-0 border-b-2 border-ink pb-3 text-xl leading-6 font-medium">
        Where it went
      </h2>
      <ul className="m-0 flex list-none flex-col p-0">
        {d.earnings.map((line) => (
          <LineRow key={line.code} line={line} />
        ))}
      </ul>
      <p className="eyebrow pt-4">Taken out</p>
      <ul className="m-0 flex list-none flex-col p-0">
        {d.taxes.map((line) => (
          <LineRow key={line.code} line={line} minus />
        ))}
      </ul>
      <div className="text-note flex items-baseline justify-between gap-4 py-3">
        <span>Total taken out</span>
        <span className="num">
          <span aria-hidden="true">−</span>
          <span className="sr-only">minus </span>
          <Money cents={d.employee_taxes_cents} />
        </span>
      </div>
      <div className="text-total flex items-baseline justify-between gap-4 border-t-2 border-ink pt-4">
        <span>You take home</span>
        <Money cents={d.net_cents} />
      </div>
    </section>
  );
}

function CorrectionRow({ c }: { c: CorrectionBrief }) {
  const href = correctionHref(c);
  return (
    <li className="flex flex-col gap-1 border-b border-line py-3">
      <span className="flex items-baseline justify-between gap-4">
        <span className="font-semibold">
          {correctionReasonLabel(c.reason)}: {formatHours(c.missed_minutes)} hours
        </span>
        <Money cents={c.gross_cents} />
      </span>
      <span className="text-note">Status: {correctionStatusLabel(c.status)}</span>
      {href && (
        <Link href={href} className="inline-flex min-h-11 items-center self-start font-semibold underline underline-offset-3">
          See the correction paystub
        </Link>
      )}
    </li>
  );
}

function CorrectionStatus({ d }: { d: Detail }) {
  if (!d.corrects_item_id && d.corrections.length === 0) return null;
  return (
    <section aria-labelledby="correction-status" className="flex flex-col gap-2 rounded-md bg-paper-alt p-6">
      <h2 id="correction-status" className="text-heading m-0">
        Correction status
      </h2>
      {d.corrects_item_id && (
        <>
          <p className="m-0 text-base text-ink-soft">
            This paystub corrects an earlier paycheck. It pays you for time you were owed.
          </p>
          <Link
            href={`/me/paystubs/${d.corrects_item_id}`}
            className="inline-flex min-h-11 items-center self-start font-semibold underline underline-offset-3"
          >
            See the original paystub
          </Link>
        </>
      )}
      {d.corrections.length > 0 && (
        <>
          <p className="m-0 text-base text-ink-soft">
            {d.corrections.length === 1 ? "A correction was opened for this paycheck." : "Corrections were opened for this paycheck."}
          </p>
          <ul className="m-0 flex list-none flex-col p-0">
            {d.corrections.map((c) => (
              <CorrectionRow key={c.id} c={c} />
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
        variant="secondary"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className="self-start"
      >
        {open ? "Hide the standard paystub" : "Show the standard paystub"}
      </Button>
      <div id={panelId} hidden={!open}>
        {open && (
          <>
            <table className="w-full border-collapse">
              <caption className="text-note pb-2 text-left">
                Standard paystub{period ? `, ${period}` : ""}
              </caption>
              <thead>
                <tr>
                  <th scope="col" className="border-b-2 border-ink pb-2 text-left text-xs font-normal tracking-[0.12em] text-ink-muted uppercase">
                    Description
                  </th>
                  <th scope="col" className="border-b-2 border-ink pb-2 text-right text-xs font-normal tracking-[0.12em] text-ink-muted uppercase">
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
                      {r.kind === "tax" ? `-${formatCents(r.cents)}` : formatCents(r.cents)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" className="text-total border-t-2 border-ink pt-3 text-left">
                    Net pay
                  </th>
                  <td className="num text-total border-t-2 border-ink pt-3 text-right">{formatCents(d.net_cents)}</td>
                </tr>
              </tfoot>
            </table>
            <p className="text-note mt-3 mb-0">Year-to-date totals are not shown in this demo.</p>
          </>
        )}
      </div>
    </section>
  );
}

function PaystubBody({ d }: { d: Detail }) {
  const shortDate = formatShortDay(d.pay_date);
  return (
    <div className="flex flex-col gap-6 px-6 pt-6 pb-6">
      <BackLink />

      <div className="flex flex-col items-start gap-3">
        <h1 className="text-title m-0">Pay for {shortDate}</h1>
        <span className="flex flex-wrap gap-1.5">
          {d.is_preview && <StatusPill current>Preview</StatusPill>}
          {d.run_type !== "regular" && <StatusPill>{runTypeLabel(d.run_type)}</StatusPill>}
        </span>
      </div>

      {d.is_preview && (
        <Banner tone="preview">This is a preview. It becomes final once payroll is approved.</Banner>
      )}

      <PartiesBlock d={d} />

      <section className="flex flex-col gap-2" aria-label="In short">
        <p className="m-0 text-base text-ink">{d.headline}</p>
        {d.memo && <p className="text-note m-0">Note from payroll: {d.memo}</p>}
      </section>

      <Breakdown d={d} />

      <p className="text-note m-0">{depositSentence(d)}</p>

      <CorrectionStatus d={d} />

      <StandardPaystub d={d} />

      <div className="flex">
        <PaystubPdfButton paystub={d} />
      </div>
    </div>
  );
}

export function PaystubDetail() {
  const { itemId } = useParams<{ itemId: string }>();
  const stub = $api.useQuery("get", "/api/me/paystubs/{item_id}", { params: { path: { item_id: itemId } } });

  if (stub.isPending) return <LoadingState label="Loading your paystub" />;
  if (stub.isError) {
    return (
      <div className="flex flex-col gap-4 p-6">
        <BackLink />
        <ErrorState error={stub.error} onRetry={() => stub.refetch()} title="We couldn't load this paystub" level={1} />
      </div>
    );
  }
  return <PaystubBody d={stub.data} />;
}
