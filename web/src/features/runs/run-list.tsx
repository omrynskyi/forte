"use client";
/**
 * Payroll runs list (C-08, design: Mgr-Run). Every run, newest pay date first (GET /api/runs), plus
 * "Create payroll for <period>" for the next open pay period (GET /api/pay-periods). The next
 * period uses the dashboard's rule (see nextOpenPeriod). Creating a run builds its items right away
 * (POST /api/runs, state draft) and opens the run page.
 */
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";

import {
  Banner,
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  Table,
  type TableColumn,
} from "@/components/ui";
import { $api, type Schemas } from "@/lib/api/client";
import { formatCents } from "@/lib/money";

import {
  formatCutoff,
  formatDate,
  formatLongDate,
  formatPeriod,
  liveRunId,
  nextOpenPeriod,
  RUN_STATE_LABEL,
  RUN_TYPE_LABEL,
  runErrorMessage,
  type PayPeriod,
} from "./run-format";
import { invalidateRunQueries } from "./run-queries";

type Run = Schemas["RunSummary"];

const COLUMNS: Array<TableColumn<Run>> = [
  {
    key: "pay_date",
    header: "Pay date",
    cell: (r) => (
      <Link href={`/payroll/runs/${r.id}`} className="font-semibold underline underline-offset-3 hover:decoration-2">
        {formatDate(r.pay_date)}
      </Link>
    ),
  },
  { key: "type", header: "Type", cell: (r) => RUN_TYPE_LABEL[r.run_type] },
  { key: "period", header: "Pay period", muted: true, cell: (r) => formatPeriod(r.period_start, r.period_end) ?? "Off-cycle" },
  {
    key: "state",
    header: "Status",
    cell: (r) => (
      <div className="flex flex-col gap-1">
        <span className={r.state === "failed" ? "font-semibold text-alert" : undefined}>{RUN_STATE_LABEL[r.state]}</span>
        {r.at_risk && <span className="text-sm font-semibold text-alert">At risk of a late paycheck</span>}
      </div>
    ),
  },
  { key: "people", header: "People", numeric: true, cell: (r) => r.employee_count },
  { key: "net", header: "Take home", numeric: true, cell: (r) => formatCents(r.totals.net_cents) },
  { key: "cost", header: "Company cost", numeric: true, cell: (r) => formatCents(r.totals.company_cost_cents) },
];

export function RunList() {
  const runsQuery = $api.useQuery("get", "/api/runs");
  const periodsQuery = $api.useQuery("get", "/api/pay-periods");
  // Generated error types are `never`; real errors are API bodies.
  const runsError: unknown = runsQuery.error;
  const periodsError: unknown = periodsQuery.error;

  const next = periodsQuery.data ? nextOpenPeriod(periodsQuery.data) : null;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-12">
      <PageHeader
        eyebrow="Payroll"
        title="Payroll runs"
        lead="Create the run for the pay period, check the preview, then send it to an Admin to approve."
      />

      {periodsQuery.isPending ? (
        <LoadingState label="Loading pay periods" />
      ) : periodsError ? (
        <ErrorState error={periodsError} title="We couldn't load pay periods" onRetry={() => void periodsQuery.refetch()} />
      ) : next ? (
        <NextPeriod period={next} />
      ) : (
        <Banner title="No pay periods yet">
          Finish company setup to choose a pay schedule. Pay periods appear here once it&apos;s set.
        </Banner>
      )}

      <section className="flex flex-col gap-4">
        <h2 className="text-heading m-0">All runs</h2>
        {runsQuery.isPending ? (
          <LoadingState label="Loading payroll runs" />
        ) : runsError || !runsQuery.data ? (
          <ErrorState error={runsError} title="We couldn't load payroll runs" onRetry={() => void runsQuery.refetch()} />
        ) : runsQuery.data.length === 0 ? (
          <EmptyState title="No payroll runs yet">
            Runs you create show up here with their status and totals.
          </EmptyState>
        ) : (
          <Table caption="Payroll runs, newest pay date first" columns={COLUMNS} rows={runsQuery.data} rowKey={(r) => r.id} />
        )}
      </section>
    </div>
  );
}

function NextPeriod({ period }: { period: PayPeriod }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const create = $api.useMutation("post", "/api/runs");
  const createError: unknown = create.error;

  const label = formatPeriod(period.start_date, period.end_date) ?? formatDate(period.pay_date);
  const existing = liveRunId(period);

  function onCreate() {
    create.mutate(
      { body: { run_type: "regular", pay_period_id: period.id } },
      {
        onSuccess: (run) => router.push(`/payroll/runs/${run.id}`),
        onSettled: () => void invalidateRunQueries(queryClient),
      },
    );
  }

  return (
    <section
      aria-labelledby="next-period"
      className="flex flex-col gap-6 border-t-2 border-b border-t-ink border-b-line py-6"
    >
      <div className="flex flex-wrap gap-x-16 gap-y-6">
        <KV label="Next pay period" id="next-period">
          {label}
        </KV>
        <KV label="Pay date">{formatLongDate(period.pay_date)}</KV>
        <KV label="Approve by">{formatCutoff(period.cutoff_at)}</KV>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        {existing ? (
          <>
            <Button variant="primary" onClick={() => router.push(`/payroll/runs/${existing}`)}>
              Open payroll for {label}
            </Button>
            <span className="text-note">
              Already started. Status: {RUN_STATE_LABEL[period.regular_run_state as keyof typeof RUN_STATE_LABEL] ?? "In progress"}.
            </span>
          </>
        ) : (
          <Button variant="primary" onClick={onCreate} disabled={create.isPending}>
            {create.isPending ? "Creating payroll…" : `Create payroll for ${label}`}
          </Button>
        )}
      </div>
      {create.isError && (
        <Banner tone="alert" title="The run wasn't created">
          {runErrorMessage(createError)}
        </Banner>
      )}
    </section>
  );
}

function KV({ label, id, children }: { label: string; id?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span id={id} className="text-xs uppercase leading-4 tracking-[0.12em] text-ink-muted">
        {label}
      </span>
      <span className="text-base">{children}</span>
    </div>
  );
}
