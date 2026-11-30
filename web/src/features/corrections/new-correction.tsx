"use client";
/**
 * Fix a mistake (C-10, design: Mgr-Correction). Reads `?item=<payroll item id>` (the paid paystub
 * that was wrong), shows that paystub, and takes the hours owed. The correction is previewed live
 * (debounced POST /api/corrections/preview) and submitted with POST /api/corrections, which creates
 * a draft correction run; we then open that run so it can be submitted for approval.
 *
 * Reason is always "Missed hours" and the run is always off-cycle (D11), so neither is a choice.
 * The design's "With the next paycheck" option is intentionally absent.
 */
import { keepPreviousData, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";

import {
  Banner,
  Button,
  Card,
  EmptyState,
  ErrorState,
  HoursField,
  LINK,
  LoadingState,
  Money,
  PageHeader,
  Row,
  Rows,
  TextField,
} from "@/components/ui";
import { formatHours } from "@/lib/money";
import { $api, type Schemas } from "@/lib/api/client";

import { formatLongDate, formatShortDate } from "../runs/run-format";
import { runTypeLabel } from "../paystubs/paystub-logic";
import {
  checkMissedHours,
  correctionBody,
  correctionErrorMessage,
  firstName,
  formatRate,
  paidForSentence,
  PREVIEW_DEBOUNCE_MS,
  previewLines,
} from "./helpers";
import { useDebouncedValue } from "./use-debounced-value";

type Detail = Schemas["PaystubDetail"];

export function NewCorrection() {
  const itemId = useSearchParams().get("item");
  if (!itemId) {
    return (
      <div className="flex max-w-2xl flex-col gap-6">
        <PageHeader back={{ href: "/corrections", label: "Corrections" }} title="Fix a mistake" />
        <EmptyState title="Choose a paycheck to fix first" level={2}>
          Corrections start from a paid payroll. Open it and choose <strong className="font-medium text-ink">Fix a mistake</strong>{" "}
          next to the person.{" "}
          <Link href="/payroll" className={LINK}>
            Go to payroll
          </Link>
        </EmptyState>
      </div>
    );
  }
  return <Loader itemId={itemId} />;
}

function Loader({ itemId }: { itemId: string }) {
  const query = $api.useQuery("get", "/api/paystubs/{item_id}", { params: { path: { item_id: itemId } } });
  const error: unknown = query.error;

  if (query.isPending) return <LoadingState label="Loading the original paycheck" />;
  if (error || !query.data) {
    return (
      <div className="flex max-w-2xl flex-col gap-4">
        <ErrorState
          error={{ detail: { message: correctionErrorMessage(error) } }}
          title="We couldn't load that paycheck"
          onRetry={() => void query.refetch()}
        />
        <Link href="/corrections" className={LINK}>
          Back to corrections
        </Link>
      </div>
    );
  }
  return <CorrectionForm itemId={itemId} stub={query.data} />;
}

function CorrectionForm({ itemId, stub }: { itemId: string; stub: Detail }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [hours, setHours] = useState("");
  const [touched, setTouched] = useState(false);
  const check = useMemo(() => checkMissedHours(hours), [hours]);
  const minutes = check.kind === "ok" ? check.minutes : null;
  const settled = useDebouncedValue(minutes, PREVIEW_DEBOUNCE_MS);
  const create = $api.useMutation("post", "/api/corrections");
  const createError: unknown = create.error;

  const preview = $api.useQuery(
    "post",
    "/api/corrections/preview",
    { body: correctionBody(itemId, settled ?? 1) },
    { enabled: settled !== null, retry: false, placeholderData: keepPreviousData, refetchOnWindowFocus: false },
  );
  const previewError: unknown = settled !== null ? preview.error : null;
  const waiting = minutes !== null && (settled !== minutes || preview.isFetching);
  const lines = minutes !== null && preview.data && !previewError ? previewLines(preview.data) : null;
  const canSubmit = minutes !== null && !waiting && !!lines && !create.isPending;

  const name = stub.employee_name;
  const wasCorrected = stub.corrections.filter((c) => c.status !== "cancelled").length;

  function submit() {
    if (!canSubmit || minutes === null) return;
    create.mutate(
      { body: correctionBody(itemId, minutes) },
      {
        onSuccess: (out) => {
          // The new run, the corrections list, and this paystub's "corrections" all changed.
          void queryClient.invalidateQueries({
            predicate: (q) =>
              typeof q.queryKey[1] === "string" &&
              ["/api/corrections", "/api/runs", "/api/paystubs", "/api/dashboard"].some((p) =>
                (q.queryKey[1] as string).startsWith(p),
              ),
          });
          router.push(`/payroll/runs/${out.correction_run_id}`);
        },
      },
    );
  }

  const first = firstName(name);
  const date = formatShortDate(stub.pay_date);

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        back={{ href: `/payroll/runs/${stub.run_id}`, label: `${date} payroll` }}
        title="Fix a mistake"
        lead={
          <>
            <strong className="font-medium text-ink">
              {name}&apos;s {date} paycheck
            </strong>{" "}
            is paid and locked. Enter the hours that were missed and Forté pays {first} only the difference, in its own run.
          </>
        }
      />

      <dl className="m-0 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm" aria-label="Correction payment path">
        <div className="flex flex-wrap items-baseline gap-1.5"><dt className="text-ink-muted">Original paycheck</dt><dd className="m-0 text-ink">{formatLongDate(stub.pay_date)}</dd></div>
        <div className="flex flex-wrap items-baseline gap-1.5"><dt className="text-ink-muted">Additional pay</dt><dd className="m-0 text-ink">{minutes !== null ? `${formatHours(minutes)} hours owed` : "Enter missed hours"}</dd></div>
        <div className="flex flex-wrap items-baseline gap-1.5"><dt className="text-ink-muted">Payment</dt><dd className="m-0 text-ink">Separately, after approval</dd></div>
      </dl>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex min-w-0 flex-col gap-6">
          <section aria-labelledby="missed-h" className="flex flex-col gap-6 rounded-lg border border-line bg-card p-6 md:p-7">
            <div className="flex flex-col gap-1">
              <h2 id="missed-h" className="text-subtitle m-0">
                Missed hours
              </h2>
              <p className="m-0 text-sm text-ink-soft">
                The only kind of correction. It&apos;s paid outside the regular schedule as soon as it&apos;s approved.
              </p>
            </div>
            <div className="grid gap-x-4 gap-y-5 [grid-template-columns:repeat(auto-fit,minmax(min(160px,100%),1fr))]">
              <HoursField
                label="Hours owed"
                value={hours}
                onChange={(raw) => setHours(raw)}
                onBlur={() => setTouched(true)}
                placeholder="6.5"
                error={touched && check.kind === "invalid" ? check.message : undefined}
                hint="Like 6.5 or 6:30."
              />
              <TextField label="Rate" value={formatRate(stub.rate_cents)} readOnly hint={`From ${first}'s pay on that paycheck.`} />
            </div>
          </section>

          <Card tone="muted" title="Original paycheck" level={2} className="gap-2">
            <Rows>
              <Row label="Employee">{name}</Row>
              <Row label="Pay date">{formatLongDate(stub.pay_date)}</Row>
              <Row label="Payroll">{runTypeLabel(stub.run_type)}</Row>
              <Row label={`${first} was paid for`}>{paidForSentence(stub.minutes, minutes)}</Row>
              <Row label="Earned">
                <Money cents={stub.gross_cents} />
              </Row>
              <Row label="Took home">
                <Money cents={stub.net_cents} />
              </Row>
            </Rows>
            <p className="m-0 mt-1 flex items-start gap-2.5 text-sm text-ink-soft">
              <LockIcon />
              <span>
                Locked. This paycheck stays exactly as it was approved.{" "}
                <Link href={`/payroll/runs/${stub.run_id}`} className={LINK}>
                  View the original payroll
                </Link>
              </span>
            </p>
            {wasCorrected > 0 && (
              <p className="text-note m-0">
                {wasCorrected === 1 ? "This paycheck already has 1 correction." : `This paycheck already has ${wasCorrected} corrections.`}{" "}
                <Link href="/corrections" className={LINK}>
                  See corrections
                </Link>
              </p>
            )}
          </Card>
        </div>

        <aside aria-labelledby="diff-h" className="flex min-w-0 flex-col gap-5 rounded-lg border border-line bg-card p-6 lg:sticky lg:top-24">
          <h2 id="diff-h" className="text-subtitle m-0">
            The difference
          </h2>
          <div aria-live="polite" aria-busy={waiting} className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <p className="text-note m-0">
                {waiting ? "Updating the numbers…" : lines ? `${first} takes home` : "Enter the hours to see the pay"}
              </p>
              <p className="text-figure m-0">{lines ? <Money cents={lines.takeHome} /> : "–"}</p>
            </div>
            <Rows>
              <Row label="Earned">{lines ? <Money cents={lines.gross} /> : "–"}</Row>
              <Row label="Withheld">
                {lines ? (
                  <span className="text-ink-soft">
                    -<Money cents={lines.withheld} />
                  </span>
                ) : (
                  "–"
                )}
              </Row>
            </Rows>
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex flex-col gap-0.5 rounded-md border border-line-strong px-4 py-3">
              <span className="text-[15px] font-medium">{date} paycheck</span>
              <span className="text-note">Paid. Stays exactly as it is.</span>
            </div>
            <svg width="16" height="20" viewBox="0 0 16 20" fill="none" stroke="var(--mark)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="ml-4">
              <path d="M8 1v16M3 12l5 5 5-5" />
            </svg>
            <div className="flex flex-col gap-0.5 rounded-md border border-ink px-4 py-3">
              <span className="text-[15px] font-medium">Correction</span>
              <span className="text-note">Paid outside the schedule, linked back to {date}</span>
            </div>
          </div>

          {previewError ? (
            <Banner tone="alert" title="We couldn't work out the pay">
              {correctionErrorMessage(previewError)}
            </Banner>
          ) : null}
          {create.isError ? (
            <Banner tone="alert" title="That didn't work">
              {correctionErrorMessage(createError)}
            </Banner>
          ) : null}

          <Button variant="primary" block onClick={submit} disabled={!canSubmit}>
            {create.isPending ? "Creating correction…" : "Create correction"}
          </Button>
          <p className="text-note m-0">
            Then submit it for approval from its page. {first} gets a new paystub marked as a correction, and both runs stay in
            history.
          </p>
        </aside>
      </div>
    </div>
  );
}

function LockIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="mt-0.5 shrink-0">
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}
