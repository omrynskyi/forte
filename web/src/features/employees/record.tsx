"use client";

// C-06: one employee's record (v2 canvas "Employee record"). Header with the person and their
// payroll status; a strip of key facts; pay history on the left (Change pay opens on demand); on the
// right, cards for personal details, direct deposit and withholding, with the audited "Show" reveal
// for SSN and bank account (NFR-6). When someone can't be paid, what's missing comes first (ER2).
// Cut by DECISIONS (not built): overtime status, personal email, vacation payout, paid-outside-Forté
// checkbox, direct-deposit hold text.
import { useParams } from "next/navigation";
import type { ReactNode } from "react";

import { Avatar, Banner, Button, Card, ErrorState, LoadingState, PageHeader, Row, Rows, Tag } from "@/components/ui";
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

/** Masked value plus a quiet Show / Hide text button (ER4). The revealed value lives only here. */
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
        <span className="font-normal text-ink-muted">Not entered yet</span>
      </Row>
    );
  }
  return (
    <Row label={label}>
      <span className="flex flex-col items-end gap-1">
        <span className="flex flex-wrap items-center justify-end gap-1">
          <span aria-live="polite" className={field === "ssn" ? "num font-mono text-[13px]" : "num text-[13px]"}>
            {value ?? masked}
          </span>
          {value ? (
            <Button variant="quiet" size="sm" onClick={() => reveal.reset()} aria-label={`Hide the ${what.toLowerCase()}`}>
              Hide
            </Button>
          ) : (
            <Button
              variant="quiet"
              size="sm"
              disabled={reveal.isPending}
              onClick={() => reveal.mutate({ params: { path: { employee_id: employeeId } }, body: { field } })}
              aria-label={`Show the full ${what.toLowerCase()}`}
            >
              {reveal.isPending ? "Showing…" : "Show"}
            </Button>
          )}
        </span>
        {(reveal.isError || value) && (
          <span className="text-note font-normal">
            {reveal.isError ? revealError(reveal.error, what) : "Shown to you only. This view was logged."}
          </span>
        )}
      </span>
    </Row>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 border-line px-6 py-5 not-last:border-b sm:not-last:border-r sm:not-last:border-b-0">
      <span className="text-note">{label}</span>
      <span className="text-total">{children}</span>
    </div>
  );
}

function Side({ employee }: { employee: Employee }) {
  const a = employee.address;
  const address = a ? [a.line1, a.line2, `${a.city}, ${a.state} ${a.zip}`].filter(Boolean).join(", ") : null;
  const withholding = describeWithholding(employee.withholding);
  const account = employee.deposit_account;
  const former = employee.status === "terminated";

  return (
    <aside className="flex min-w-0 flex-col gap-6">
      {!employee.ready && !former && (
        <Card tone="muted" title="Can't be paid yet" level={2}>
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[15px] font-medium text-ink">
            {missingLabels(employee.missing).map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
          <p className="text-note m-0">{employee.first_name} adds these when they finish onboarding.</p>
        </Card>
      )}

      <Card title="Personal" level={2} className="gap-2">
        <Rows>
          <Row label="Work email">
            <span className="break-all">{employee.email}</span>
          </Row>
          <Row label="Home address">{address ?? <span className="font-normal text-ink-muted">Not entered yet</span>}</Row>
          <SensitiveRow
            label="SSN"
            field="ssn"
            employeeId={employee.id}
            masked={employee.ssn_last4 ? `•••-••-${employee.ssn_last4}` : null}
            what="Social Security number"
          />
        </Rows>
      </Card>

      <Card title="Direct deposit" level={2} className="gap-2">
        <Rows>
          <SensitiveRow
            label="Account"
            field="bank_account_number"
            employeeId={employee.id}
            masked={account ? describeAccount(account.account_type, account.account_last4) : null}
            what="Bank account number"
          />
        </Rows>
        <p className="text-note m-0">Showing a full number is logged with your name.</p>
      </Card>

      <Card title="Tax withholding" level={2} className="gap-2">
        <p className="m-0 text-[15px] text-ink">{withholding ?? <span className="text-ink-muted">Not entered yet</span>}</p>
        <p className="text-note m-0">Only {employee.first_name} can change this.</p>
      </Card>
    </aside>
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
  const name = `${employee.first_name} ${employee.last_name}`;
  const pay = employee.compensation ? formatPay(employee.compensation.pay_type, employee.compensation.amount_cents) : null;
  const status = former ? (
    <Tag tone="quiet">Former employee</Tag>
  ) : employee.ready ? (
    <Tag>Ready for payroll</Tag>
  ) : (
    <Tag tone="solid">Needs setup</Tag>
  );

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        back={{ href: "/employees", label: "Employees" }}
        aside={<Avatar name={name} size="lg" />}
        title={name}
        lead={`${employee.job_title}${employee.compensation ? `, ${employee.compensation.pay_type === "hourly" ? "hourly" : "salaried"}` : ""}.`}
        actions={status}
      />
      {own && (
        <Banner tone="info" title="This is your own record">
          Someone else has to change your pay or end your employment.
        </Banner>
      )}

      <div className="grid overflow-hidden rounded-lg border border-line bg-card sm:grid-cols-3">
        <Fact label="Pay rate">{pay ?? <span className="text-ink-muted">Not set</span>}</Fact>
        <Fact label={former ? "Last day" : "Started"}>
          {former && employee.end_date ? formatDate(employee.end_date) : formatDate(employee.hire_date)}
        </Fact>
        <Fact label={former ? "How it ended" : "Status"}>
          {former ? (separationLabel(employee.separation_type) ?? "Ended") : statusLabel(employee.status, employee.membership_status)}
        </Fact>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex min-w-0 flex-col gap-10">
          <PayHistory employee={employee} own={own} />
          <TerminateSection employee={employee} own={own} />
        </div>
        <Side employee={employee} />
      </div>
    </div>
  );
}
