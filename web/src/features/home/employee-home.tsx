"use client";

// Task D-02: Employee home (v2 canvas "Employee home"). No "Clock in" button or "You're not clocked
// in" (cut, see docs/DESIGN_NOTES.md): hours are entered on /me/hours.
//
// The fact the employee came for is the biggest thing on the screen (EH1): their next take-home
// when a preview exists (the one dark surface), otherwise the pay date itself on a quiet card, never
// a dark "nothing to see" tile (EH2).
import Link from "next/link";
import type { ReactNode } from "react";

import { Avatar, Banner, Chevron, ErrorState, LINK, LoadingState, Money } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { $api } from "@/lib/api/client";
import type { Schemas } from "@/lib/api/client";
import { formatHours } from "@/lib/money";

import { scheduleDay, scheduleRange } from "../schedule/dates";
import { periodForPayday } from "../schedule/dates";
import { formatPayDay, formatShortDay } from "./dates";

type Home = Schemas["HomeOut"];

function Arrow() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12h14" />
      <path d="M13 6l6 6-6 6" />
    </svg>
  );
}

function NextPay({ home }: { home: Home }) {
  const { upcoming } = home;
  const payDate = upcoming?.pay_date ?? home.next_pay_date;
  if (upcoming) {
    return (
      <Link href={`/me/paystubs/${upcoming.id}`} className="inverse flex flex-col gap-2 rounded-lg p-6 no-underline">
        <span className="text-label text-on-ink-soft">Next payday, {formatPayDay(upcoming.pay_date)}</span>
        <Money cents={upcoming.net_cents} className="text-figure-xl" />
        <span className="text-[15px] text-on-ink-soft">You take home. This is a preview. It becomes final once payroll is paid.</span>
        <span className="mt-2 inline-flex items-center gap-1.5 text-[15px] font-medium">
          See how it adds up <Arrow />
        </span>
      </Link>
    );
  }
  return (
    <section aria-labelledby="next-pay" className="flex flex-col gap-1.5 rounded-lg border border-line bg-card p-6">
      <span id="next-pay" className="text-label">
        Next payday
      </span>
      <span className="text-figure">{payDate ? formatPayDay(payDate) : "Not scheduled yet"}</span>
      <span className="text-sm text-ink-soft">
        {payDate
          ? "Your pay preview shows up here once payroll is submitted."
          : "It shows up here once your company schedules payroll."}
      </span>
    </section>
  );
}

function Tile({ href, label, value, action }: { href: string; label: string; value: ReactNode; action: string }) {
  return (
    <Link
      href={href}
      className="flex flex-col gap-1.5 rounded-lg border border-line bg-card p-[18px] transition-[border-color,transform] hover:-translate-y-0.5 hover:border-line-strong"
    >
      <span className="text-note">{label}</span>
      <span className="text-figure text-[26px]">{value}</span>
      <span className="text-sm font-medium text-ink">{action}</span>
    </Link>
  );
}

function RecentStubs({ stubs }: { stubs: Home["recent"] }) {
  return (
    <section aria-labelledby="recent-h" className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="recent-h" className="text-label m-0">
          Recent paystubs
        </h2>
        <Link href="/me/paystubs" className={cx(LINK, "text-sm")}>
          All paystubs
        </Link>
      </div>
      {stubs.length === 0 ? (
        <p className="m-0 rounded-lg border border-line bg-card px-4 py-4 text-[15px] text-ink-soft">
          Your paystubs show up here after your first payday.
        </p>
      ) : (
        <ul className="m-0 list-none overflow-hidden rounded-lg border border-line bg-card p-0">
          {stubs.slice(0, 3).map((stub) => (
            <li key={stub.id} className="border-b border-line last:border-b-0">
              <Link href={`/me/paystubs/${stub.id}`} className="flex min-h-[60px] items-center justify-between gap-3 px-4 py-3 hover:bg-paper-alt focus-visible:bg-paper-alt focus-visible:underline">
                <span className="font-medium">{formatShortDay(stub.pay_date)}</span>
                <span className="flex items-center gap-2">
                  <Money cents={stub.net_cents} className="font-medium" />
                  <Chevron />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function EmployeeHome() {
  const home = $api.useQuery("get", "/api/me/home", {}, { staleTime: 30_000 });

  if (home.isPending) return <LoadingState layout="detail" className="px-5 pt-6" label="Loading your pay" />;
  if (home.isError) {
    return (
      <div className="p-5">
        <ErrorState error={home.error} onRetry={() => home.refetch()} level={1} />
      </div>
    );
  }

  const data = home.data;
  const last = data.recent[0];
  const schedulePayDate = data.upcoming?.pay_date ?? data.next_pay_date;
  const period = schedulePayDate && (!data.upcoming || data.upcoming.run_type === "regular") ? periodForPayday(schedulePayDate) : null;
  return (
    <div className="flex flex-col gap-6 px-5 pt-6 pb-7">
      <div className="flex min-h-12 items-center justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <p className="text-note m-0">{data.company_name}</p>
          <h1 className="text-title m-0 text-[28px]">Hi, {data.first_name}</h1>
        </div>
        <Avatar name={data.first_name} />
      </div>

      {!data.onboarding_complete && (
        <Banner tone="warning" title="Finish setting up">
          We need a few details before your first paycheck.{" "}
          <Link href="/me/onboarding/address" className={LINK}>
            Continue setup
          </Link>
        </Banner>
      )}

      <NextPay home={data} />
      {schedulePayDate && <dl className="m-0 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm" aria-label="Payroll schedule">
        {period && <div className="flex flex-wrap items-baseline gap-1.5"><dt className="text-ink-muted">Work period</dt><dd className="m-0 text-ink">{scheduleRange(period.start, period.end)}</dd></div>}
        <div className="flex flex-wrap items-baseline gap-1.5"><dt className="text-ink-muted">Payday</dt><dd className="m-0 text-ink">{scheduleDay(schedulePayDate)}</dd></div>
      </dl>}

      {(data.is_hourly || last) && (
        <div className={cx("grid gap-3", data.is_hourly && last ? "grid-cols-2" : "grid-cols-1")}>
          {data.is_hourly && (
            <Tile
              href="/me/hours"
              label="Hours this pay period"
              value={`${formatHours(data.minutes_this_period ?? 0)} h`}
              action="Add or review hours"
            />
          )}
          {last && (
            <Tile
              href={`/me/paystubs/${last.id}`}
              label={`Last paycheck, ${formatShortDay(last.pay_date)}`}
              value={<Money cents={last.net_cents} />}
              action="View paystub"
            />
          )}
        </div>
      )}

      <RecentStubs stubs={data.recent} />
    </div>
  );
}
