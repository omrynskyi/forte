"use client";

// C-06: one employee's record (docs/design/screens/Mgr-Employee.dc.html). Details with masked SSN
// and bank account (the audited "Show" reveal, NFR-6), pay history, and end employment.
// Cut by DECISIONS (not built): overtime status, personal email, vacation payout, paid-outside-Forté
// checkbox, direct-deposit hold text.
import { useParams } from "next/navigation";
import type { ReactNode } from "react";

import { Banner, Button, ErrorState, LoadingState, PageHeader } from "@/components/ui";
import { $api, apiErrorCode } from "@/lib/api/client";
import type { Schemas } from "@/lib/api/client";
import { useMe } from "@/lib/session";

import { formatPay, missingLabels, statusLabel } from "./helpers";
import { PayHistory } from "./pay-history";
import {
  describeAccount,
  describeWithholding,
  formatDate,
  isOwnRecord,
  revealError,
  separationLabel,
} from "./record-helpers";
import { TerminateSection } from "./terminate-dialog";

type Employee = Schemas["EmployeeOut"];

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-b border-line py-3.5">
      <dt className="text-sm text-ink-muted">{label}</dt>
      <dd className="m-0 text-right text-base text-ink">{children}</dd>
    </div>
  );
}

/** Masked value plus a Show / Hide button. The revealed value lives only in this component. */
function SensitiveRow({
  label,
  field,
  employeeId,
  masked,
  what,
}: {
  label: string;
  field: "ssn" | "bank_account_number";
  employeeId: string;
  masked: string | null;
  what: string;
}) {
  const reveal = $api.useMutation("post", "/api/employees/{employee_id}/reveal");
  const value = reveal.data?.value;

  if (!masked) {
    return (
      <Row label={label}>
        <span className="text-ink-soft">Not entered yet</span>
      </Row>
    );
  }
  return (
    <Row label={label}>
      <span className="flex flex-col items-end gap-2">
        <span className="flex flex-wrap items-center justify-end gap-3">
          <span aria-live="polite" className="num">
            {value ?? masked}
          </span>
          {value ? (
            <Button size="sm" onClick={() => reveal.reset()} aria-label={`Hide the ${what.toLowerCase()}`}>
              Hide
            </Button>
          ) : (
            <Button
              size="sm"
              disabled={reveal.isPending}
              onClick={() => reveal.mutate({ params: { path: { employee_id: employeeId } }, body: { field } })}
              aria-label={`Show the full ${what.toLowerCase()}`}
            >
              {reveal.isPending ? "Showing…" : "Show"}
            </Button>
          )}
        </span>
        <span className="text-note">
          {reveal.isError
            ? revealError(reveal.error, what)
            : value
              ? "Shown to you only. This view was logged in the audit trail."
              : "Showing the full number is logged in the audit trail."}
        </span>
      </span>
    </Row>
  );
}

function Details({ employee }: { employee: Employee }) {
  const a = employee.address;
  const address = a ? [a.line1, a.line2, `${a.city}, ${a.state} ${a.zip}`].filter(Boolean).join(", ") : null;
  const withholding = describeWithholding(employee.withholding);
  const account = employee.deposit_account;
  const former = employee.status === "terminated";

  return (
    <section className="flex flex-col" aria-labelledby="details-heading">
      <h2 id="details-heading" className="text-heading m-0 mb-3 border-b-2 border-ink pb-3">
        Details
      </h2>
      <dl className="m-0">
        <Row label="Work email">{employee.email}</Row>
        <Row label="Employee number">#{employee.employee_number}</Row>
        <Row label="Employment">
          {former
            ? `Former employee. Last day ${employee.end_date ? formatDate(employee.end_date) : "not set"}.`
            : statusLabel(employee.status, employee.membership_status)}
        </Row>
        {former && separationLabel(employee.separation_type) && (
          <Row label="How it ended">{separationLabel(employee.separation_type)}</Row>
        )}
        <Row label="Home address">{address ?? <span className="text-ink-soft">Not entered yet</span>}</Row>
        <Row label="Tax withholding">
          {withholding ? (
            <>
              {withholding} <span className="text-ink-soft">Only {employee.first_name} can change this.</span>
            </>
          ) : (
            <span className="text-ink-soft">Not entered yet</span>
          )}
        </Row>
        <SensitiveRow
          label="Social Security number"
          field="ssn"
          employeeId={employee.id}
          masked={employee.ssn_last4 ? `Ending ${employee.ssn_last4}` : null}
          what="Social Security number"
        />
        <SensitiveRow
          label="Direct deposit"
          field="bank_account_number"
          employeeId={employee.id}
          masked={account ? describeAccount(account.account_type, account.account_last4) : null}
          what="Bank account number"
        />
        <Row label="Ready to be paid">
          {employee.ready ? (
            "Ready"
          ) : (
            <span>
              <span className="sr-only">Missing: </span>
              {missingLabels(employee.missing).join(", ")}
            </span>
          )}
        </Row>
      </dl>
    </section>
  );
}

export function EmployeeRecord() {
  const { employeeId } = useParams<{ employeeId: string }>();
  const me = useMe();
  const query = $api.useQuery("get", "/api/employees/{employee_id}", {
    params: { path: { employee_id: employeeId } },
  });

  if (query.isPending) return <LoadingState label="Loading this employee" />;
  if (query.error) {
    const missing = apiErrorCode(query.error) === "not_found";
    return (
      <ErrorState
        error={query.error}
        onRetry={missing ? undefined : () => void query.refetch()}
        title={missing ? "We couldn't find this employee" : "We couldn't load this employee"}
      />
    );
  }

  const employee = query.data;
  const own = isOwnRecord(me.data?.employee_id, employee.id);
  const former = employee.status === "terminated";
  const pay = employee.compensation ? formatPay(employee.compensation.pay_type, employee.compensation.amount_cents) : null;
  const lead = [
    employee.job_title,
    pay ?? "No pay rate yet",
    former && employee.end_date
      ? `Left ${formatDate(employee.end_date)}`
      : `Started ${formatDate(employee.hire_date)}`,
  ].join(". ");

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-12 p-8">
      <PageHeader eyebrow="Employees" title={`${employee.first_name} ${employee.last_name}`} lead={`${lead}.`} />
      {own && (
        <Banner tone="info" title="This is your own record">
          Someone else has to change your pay or end your employment.
        </Banner>
      )}
      <Details employee={employee} />
      <PayHistory employee={employee} own={own} />
      <TerminateSection employee={employee} own={own} />
    </div>
  );
}
