"use client";

// Task D-04: Emp-Hours (docs/design/screens/Emp-Hours.dc.html). Hours are typed per day
// ("7.5" or "7:30"), not as start/end times, and there is no overtime line (cut, see
// docs/DESIGN_NOTES.md and D14). There is no "submit" step: the manager approves or rejects.
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useId, useState, useRef } from "react";

import { Banner, Button, Card, EmptyState, ErrorState, LINK, LoadingState, borderFor } from "@/components/ui";
import { $api, apiErrorCode, apiErrorMessage } from "@/lib/api/client";
import type { Schemas } from "@/lib/api/client";
import { formatHours } from "@/lib/money";

import {
  buildDrafts,
  formatDayLabel,
  formatPeriodRange,
  hasChanges,
  parseDayHours,
  periodDays,
  planSave,
  statusNotice,
  todayPacific,
  totalMinutes,
} from "./hours-logic";
import type { Drafts, StatusNotice } from "./hours-logic";

import { splitWeeks, weekLabel } from "../timesheets/helpers";

type Sheet = Schemas["TimesheetOut"];

const TIMESHEET_PATH = "/api/me/timesheet";

/** One status line ("Approved by Ana") with the manager's note under it, muted (EHr1). */
function Notice({ notice }: { notice: StatusNotice }) {
  return (
    <Banner tone={notice.tone} title={notice.title}>
      <p className="m-0">{notice.body}</p>
      {notice.note && (
        <p className="m-0 mt-1.5 text-ink-soft">
          <span className="sr-only">Note from your manager: </span>“{notice.note}”
        </p>
      )}
    </Banner>
  );
}

function Header({ minutes, range, editable }: { minutes: number | null; range: string | null; editable: boolean }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <p className="text-note m-0">{range ?? "This pay period"}</p>
        <h1 className="text-title m-0 text-[28px]">Hours</h1>
      </div>
      <div className="flex flex-col gap-1 rounded-lg border border-line bg-card p-5">
        <span className="text-note">So far this pay period</span>
        <span className="text-figure" aria-live="polite">
          {minutes === null ? "Total unavailable" : `${formatHours(minutes)} hours`}
        </span>
        {editable && <span className="text-sm text-ink-soft">Enter the hours you worked each day. Type 7.5 or 7:30.</span>}
      </div>
    </div>
  );
}

function DayRow({
  iso,
  isToday,
  value,
  error,
  onBlur,
  readOnly,
  onChange,
}: {
  iso: string;
  isToday: boolean;
  value: string;
  error?: string;
  onBlur: () => void;
  readOnly: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  const label = formatDayLabel(iso);
  return (
    <div className="flex flex-col gap-1 border-b border-line px-4 py-2 last:border-b-0">
      <div className="flex min-h-12 items-center justify-between gap-4">
        {readOnly ? (
          <>
            <span>
              {label}
              {isToday && <span className="ml-2 rounded-sm border border-line px-1.5 text-xs">Today</span>}
            </span>
            <span className="num font-medium">{value === "" ? "–" : value}</span>
          </>
        ) : (
          <>
            <label htmlFor={id} className="flex flex-col">
              <span>{label}</span>
              {isToday && <span className="self-start rounded-sm border border-line px-1.5 text-xs">Today</span>}
            </label>
            <input
              id={id}
              type="text"
              inputMode="text"
              autoComplete="off"
              placeholder="0"
              value={value}
              onChange={(e) => onChange(e.target.value)}
              onBlur={onBlur}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
              className={`num box-border h-12 w-28 shrink-0 rounded-sm border bg-card px-3.5 text-right text-base text-ink placeholder:text-ink-muted hover:border-ink-soft focus-visible:border-ink ${borderFor(
                error,
              )}`}
            />
          </>
        )}
      </div>
      {error && (
        <p id={errorId} className="m-0 text-[13px] font-medium text-alert">
          {label}: {error}
        </p>
      )}
    </div>
  );
}

function HoursForm({ sheet }: { sheet: Sheet }) {
  const queryClient = useQueryClient();
  const { start_date, end_date } = sheet.pay_period;
  const formRef = useRef<HTMLFormElement>(null);
  const today = todayPacific();
  const days = periodDays(start_date, end_date, today);
  const editable = sheet.editable;
  const rejected = sheet.status === "rejected";

  const [drafts, setDrafts] = useState<Drafts>(() => buildDrafts(days, sheet.entries));
  const [touched, setTouched] = useState<Set<string>>(() => new Set());
  const [justSaved, setJustSaved] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const save = $api.useMutation("put", "/api/me/timesheet/entries");

  // Validate on blur or submit so partial entries such as "7:" do not shift the form.
  const errors: Record<string, string> = {};
  for (const d of days) {
    const p = parseDayHours(drafts[d] ?? "");
    if (p.kind === "invalid" && touched.has(d)) errors[d] = p.message;
  }

  const minutes = totalMinutes(days, drafts, sheet.entries);
  const dirty = hasChanges(days, drafts, sheet.entries);
  const canSave = editable && (dirty || rejected) && !save.isPending;
  const notice = statusNotice(sheet.status, editable, sheet.review_note, sheet.reviewed_by_name);

  function edit(iso: string, value: string) {
    setDrafts((prev) => ({ ...prev, [iso]: value }));

    setJustSaved(false);
    setMessage(null);
  }

  function submit() {
    const plan = planSave(days, drafts, sheet.entries, rejected);
    if (plan.kind === "invalid") {
      setTouched(new Set(Object.keys(plan.errors)));
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus());
      setMessage("Fix the hours marked below, then save again.");
      return;
    }
    if (plan.kind === "nothing") {
      setMessage(rejected ? "Add your hours for at least one day, then save." : "There's nothing new to save.");
      return;
    }
    setMessage(null);
    save.mutate(
      { body: { entries: plan.entries } },
      {
        onSuccess: (out) => {
          setDrafts(buildDrafts(days, out.entries));
          setTouched(new Set());
          setJustSaved(true);
          void queryClient.invalidateQueries({ queryKey: $api.queryOptions("get", TIMESHEET_PATH, {}).queryKey });
          void queryClient.invalidateQueries({ queryKey: $api.queryOptions("get", "/api/me/home", {}).queryKey });
        },
        onError: (err) => {
          // A manager may have approved, or payroll may have been submitted, while this was open.
          if (apiErrorCode(err) === "timesheet_locked") {
            void queryClient.invalidateQueries({ queryKey: $api.queryOptions("get", TIMESHEET_PATH, {}).queryKey });
          }
        },
      },
    );
  }

  const saveError: unknown = save.error;

  return (
    <div className="flex flex-col gap-6 px-5 pt-6 pb-7">
      <Header minutes={minutes} range={formatPeriodRange(start_date, end_date)} editable={editable} />

      {notice && <Notice notice={notice} />}

      {days.length === 0 ? (
        <EmptyState title="Nothing to log yet" level={2}>This pay period hasn&apos;t started. Come back on {formatDayLabel(start_date)}.</EmptyState>
      ) : (
        <form
          ref={formRef}
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <section aria-label="Hours by day" className="flex flex-col gap-4">
            {splitWeeks(days).map((week) => (
              <div key={week[0]} className="rounded-lg border border-line bg-card">
                <h2 className="m-0 flex justify-between gap-2 border-b border-line p-4 text-sm font-medium">
                  <span>{weekLabel(week)}</span>
                  <span className="num">{formatHours(totalMinutes(week, drafts, sheet.entries))} h</span>
                </h2>
                {week.map((iso) => (
                  <DayRow
                    key={iso}
                    iso={iso}
                    isToday={iso === today}
                    onBlur={() => setTouched((prev) => new Set(prev).add(iso))}
                    value={drafts[iso] ?? ""}
                    error={errors[iso]}
                    readOnly={!editable}
                    onChange={(v) => edit(iso, v)}
                  />
                ))}
              </div>
            ))}
          </section>

          {end_date > today && (
            <p className="text-note m-0">Days after today show up here as the period goes on.</p>
          )}

          {editable && (
            <div className={dirty ? "sticky bottom-[calc(4.25rem+max(1.25rem,env(safe-area-inset-bottom)))] flex flex-col gap-3 bg-paper py-2 [form:has(input:focus)_&]:static" : "flex flex-col gap-3"}>
              <Button loading={save.isPending} type="submit" variant="primary" block disabled={!canSave}>
                {rejected ? "Save and send again" : "Save hours"}
              </Button>
              {!dirty && !rejected && !justSaved && <p className="text-note m-0">Change a day to save.</p>}
              {justSaved && (
                <p role="status" className="m-0 font-medium text-ink">
                  Saved. Your manager will review these hours.
                </p>
              )}
              {message && (
                <p role="alert" className="m-0 text-sm font-medium text-alert">
                  {message}
                </p>
              )}
              {save.isError && (
                <Banner tone="alert" title="We couldn't save your hours">
                  {apiErrorMessage(saveError)}
                </Banner>
              )}
            </div>
          )}
        </form>
      )}
    </div>
  );
}

/** The sheet can't be read once payroll is submitted (the API answers 409), so say why and show the total from home. */
function LockedNoSheet() {
  const home = $api.useQuery("get", "/api/me/home", {}, { staleTime: 30_000 });
  const minutes = home.data?.minutes_this_period;
  return (
    <div className="flex flex-col gap-6 px-5 pt-6 pb-7">
      <Header minutes={minutes ?? null} range={null} editable={false} />
      <Notice notice={statusNotice("locked", false, null, null)!} />
    </div>
  );
}

function SalariedNote() {
  return (
    <div className="flex flex-col gap-6 px-5 pt-6 pb-7">
      <h1 className="text-title m-0 text-[28px]">No hours to log</h1>
      <Card>
        <p className="m-0 text-[15px] text-ink-soft">
          You&apos;re paid a salary, so your pay is the same each pay period. There&apos;s nothing to enter here.
        </p>
      </Card>
      <Link href="/me/paystubs" className={`${LINK} inline-flex min-h-11 items-center self-start`}>
        See your paystubs
      </Link>
    </div>
  );
}

export function LogHours() {
  const sheet = $api.useQuery("get", TIMESHEET_PATH, {}, { retry: false, refetchOnWindowFocus: false });

  if (sheet.isPending) return <LoadingState layout="hours" className="px-5 pt-6" label="Loading your hours" />;
  if (sheet.isError) {
    const code = apiErrorCode(sheet.error);
    if (code === "not_hourly") return <SalariedNote />;
    if (code === "timesheet_locked") return <LockedNoSheet />;
    if (code === "no_open_period") {
      const next = (sheet.error as { detail?: { next_start_date?: unknown } } | null)?.detail?.next_start_date;
      return (
        <div className="p-5">
          <EmptyState title="No pay period is open" level={1}>
            {typeof next === "string"
              ? `Your next pay period starts ${formatDayLabel(next)}. You can log hours from then.`
              : "There's no pay period to log hours for right now. Check back once the next one starts."}
          </EmptyState>
        </div>
      );
    }
    return (
      <div className="p-6">
        <ErrorState error={sheet.error} onRetry={() => sheet.refetch()} level={1} />
      </div>
    );
  }
  return <HoursForm key={sheet.data.id} sheet={sheet.data} />;
}
