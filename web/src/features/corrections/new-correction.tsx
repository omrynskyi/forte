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
import type { ReactNode } from "react";

import {
  Banner,
  Button,
  Card,
  EmptyState,
  ErrorState,
  HoursField,
  LoadingState,
  Money,
  PageHeader,
  TextField,
} from "@/components/ui";
import { $api, type Schemas } from "@/lib/api/client";

import { formatDate, formatLongDate } from "../runs/run-format";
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
      <div className="mx-auto flex max-w-2xl flex-col gap-6">
        <PageHeader eyebrow="Corrections" title="Fix a mistake" />
        <EmptyState title="Choose a paycheck to fix first">
          Corrections start from a paid payroll run. Open the run and choose <strong>Fix a mistake</strong> next to
          the person.{" "}
          <Link href="/payroll" className="underline underline-offset-3 hover:decoration-2">
            Go to payroll runs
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
      <div className="mx-auto flex max-w-2xl flex-col gap-4">
        <ErrorState
          error={{ detail: { message: correctionErrorMessage(error) } }}
          title="We couldn't load that paycheck"
          onRetry={() => void query.refetch()}
        />
        <Link href="/corrections" className="text-base underline underline-offset-3 hover:decoration-2">
          Back to corrections
        </Link>
      </div>
    );
  }
  return <CorrectionForm itemId={itemId} stub={query.data} />;
}

function KV({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-b border-line-soft py-3 last:border-b-0">
      <span className="text-sm text-ink-muted">{label}</span>
      <span className="text-base text-ink">{children}</span>
    </div>
  );
}

function Line({ label, children, muted }: { label: string; children: ReactNode; muted?: boolean }) {
  return (
    <div className="num flex items-baseline justify-between gap-4 border-b border-line-soft py-3 text-base">
      <span>{label}</span>
      <span className={muted ? "text-ink-soft" : undefined}>{children}</span>
    </div>
  );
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

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-12">
      <header className="flex flex-col gap-2">
        <p className="eyebrow">
          <Link href="/corrections" className="hover:underline">
            Corrections
          </Link>
        </p>
        <h1 className="text-title m-0">Fix a mistake</h1>
        <p className="text-lead m-0">
          Approved runs lock, so we don&apos;t edit them. We fix a mistake with a new run that points back to the
          original.
        </p>
      </header>

      <section className="grid items-start gap-8 [grid-template-columns:repeat(auto-fit,minmax(min(380px,100%),1fr))]">
        <Card tone="muted" eyebrow="Original paycheck" title={`${formatDate(stub.pay_date)} paycheck`}>
          <div className="flex flex-col">
            <KV label="Employee">{name}</KV>
            <KV label="Pay date">{formatLongDate(stub.pay_date)}</KV>
            <KV label="Run type">{runTypeLabel(stub.run_type)}</KV>
            <KV label={`${firstName(name)} was paid for`}>{paidForSentence(stub.minutes, minutes)}</KV>
            <KV label="Earned">
              <Money cents={stub.gross_cents} />
            </KV>
            <KV label="Took home">
              <Money cents={stub.net_cents} />
            </KV>
          </div>
          <p className="m-0 mt-2 flex items-start gap-3 border-t-2 border-ink pt-4 text-sm text-ink-soft">
            <LockIcon />
            <span>
              Locked. This paycheck stays exactly as it was approved.{" "}
              <Link href={`/payroll/runs/${stub.run_id}`} className="underline underline-offset-3 hover:decoration-2">
                View the original run
              </Link>
            </span>
          </p>
          {wasCorrected > 0 && (
            <p className="text-note m-0">
              {wasCorrected === 1 ? "This paycheck already has 1 correction." : `This paycheck already has ${wasCorrected} corrections.`}{" "}
              <Link href="/corrections" className="underline underline-offset-3 hover:decoration-2">
                See corrections
              </Link>
            </p>
          )}
        </Card>

        <Card tone="raised" eyebrow="Correction run" title={name}>
          <div className="flex flex-col gap-5">
            <TextField
              label="Reason"
              value="Missed hours"
              readOnly
              hint="Missed hours is the only kind of correction. It's paid off-cycle, as soon as it's approved."
            />
            <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(140px,100%),1fr))]">
              <HoursField
                label="Hours owed"
                value={hours}
                onChange={(raw) => setHours(raw)}
                onBlur={() => setTouched(true)}
                placeholder="6.5"
                error={touched && check.kind === "invalid" ? check.message : undefined}
                hint="Like 6.5 or 6:30."
              />
              <TextField label="Rate" value={formatRate(stub.rate_cents)} readOnly />
            </div>
            <p className="text-note m-0">
              The rate comes from {firstName(name)}&apos;s pay history on that paycheck. You can&apos;t change it here.
            </p>
          </div>

          <div aria-live="polite" aria-busy={waiting} className="mt-6 flex flex-col">
            <p className="eyebrow mb-1">
              {waiting ? "Updating the numbers…" : lines ? "What this pays" : "Enter the hours to see the pay"}
            </p>
            <Line label="You earned">{lines ? <Money cents={lines.gross} /> : "–"}</Line>
            <Line label="Withheld" muted>
              {lines ? <>-<Money cents={lines.withheld} /></> : "–"}
            </Line>
            <div className="num text-total mt-1 flex items-baseline justify-between gap-4 border-t-2 border-ink pt-4 font-semibold">
              <span>{firstName(name)} takes home</span>
              <span>{lines ? <Money cents={lines.takeHome} /> : "–"}</span>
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

          <div className="mt-4 flex flex-wrap items-center gap-4">
            <Button variant="primary" onClick={submit} disabled={!canSubmit}>
              {create.isPending ? "Creating correction…" : "Create correction"}
            </Button>
            <span className="text-note">Then send it for approval from its run page.</span>
          </div>
        </Card>
      </section>

      <section className="grid gap-6 [grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr))]">
        <Card tone="muted" eyebrow={`${firstName(name)} sees`} title="A notice and a new paystub">
          <p className="m-0">
            The paystub is marked as a correction on the {formatDate(stub.pay_date)} paycheck, with the reason and the
            math.
          </p>
        </Card>
        <Card tone="muted" eyebrow="Your records show" title="Two runs, linked">
          <p className="m-0">
            Both runs stay in history. Nothing is overwritten, and the audit log shows who fixed what and when.
          </p>
        </Card>
      </section>
    </div>
  );
}

function LockIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="mt-0.5 shrink-0">
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}
