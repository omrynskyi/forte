"use client";

// Task D-02: Employee home (v2 canvas "Employee home"). No "Clock in" button or "You're not clocked
// in" (cut, see docs/DESIGN_NOTES.md): hours are entered on /me/hours.
//
// The fact the employee came for is the biggest thing on the screen (EH1): their next take-home
// when a preview exists (the one dark surface), otherwise the pay date itself on a quiet card, never
// a dark "nothing to see" tile (EH2).
import Link from "next/link";
import { Avatar, Banner, Chevron, ErrorState, LINK, LoadingState, Money } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { $api } from "@/lib/api/client";
import type { Schemas } from "@/lib/api/client";
import { formatHours } from "@/lib/money";

import { scheduleRange } from "../schedule/dates";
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
  const period = payDate && (!upcoming || upcoming.run_type === "regular") ? periodForPayday(payDate) : null;
  if (upcoming) {
    return (
      <Link href={`/me/paystubs/${upcoming.id}`} className="inverse flex flex-col gap-3 rounded-lg p-6 no-underline">
        <span className="text-label text-on-ink-soft">Next payday, {formatPayDay(upcoming.pay_date)}</span>
        <Money cents={upcoming.net_cents} className="text-figure-xl" />
        <span className="text-[15px] text-on-ink-soft">You take home. This is a preview. It becomes final once payroll is paid.</span>
        {period && <span className="text-sm text-on-ink-soft">Work period {scheduleRange(period.start, period.end)}</span>}
        <span className="mt-2 inline-flex min-h-11 items-center justify-between gap-3 border-t border-current/20 pt-3 text-[15px] font-medium">
          See how it adds up <Arrow />
        </span>
      </Link>
    );
  }
  return (
    <section aria-labelledby="next-pay" className="overflow-hidden rounded-lg border border-line-strong bg-card">
      <div className="flex flex-col gap-3 p-6">
        <h2 id="next-pay" className="text-label m-0 flex items-center gap-2">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="5" width="18" height="16" rx="2" />
            <path d="M16 3v4M8 3v4M3 11h18" />
          </svg>
          Next payday
        </h2>
        <span className="text-[40px] leading-[1.1] font-medium tracking-[-0.03em] text-balance">
          {payDate ? <time dateTime={payDate}>{formatPayDay(payDate)}</time> : "Not scheduled yet"}
        </span>
        {period && (
          <dl className="m-0 flex flex-wrap gap-x-2 text-sm" aria-label="Payroll schedule">
            <dt className="text-ink-muted">Work period</dt>
            <dd className="m-0">{scheduleRange(period.start, period.end)}</dd>
          </dl>
        )}
      </div>
      <p className="m-0 border-t border-line bg-paper-alt px-6 py-4 text-sm leading-relaxed text-ink-soft">
        {payDate
          ? "Your pay preview shows up here once payroll is submitted."
          : "It shows up here once your company schedules payroll."}
      </p>
    </section>
  );
}

function Hours({ minutes }: { minutes: number }) {
  return (
    <Link href="/me/hours" className="group flex min-h-24 items-center justify-between gap-4 py-2 transition-colors hover:bg-paper-alt">
      <span className="flex flex-col gap-1">
        <span className="text-label">Hours this pay period</span>
        <span className="inline-flex items-center gap-2 text-sm font-medium underline decoration-line-strong underline-offset-4 group-hover:decoration-ink">
          Add or review hours <Arrow />
        </span>
      </span>
      <span className="text-figure text-[36px]">
        {formatHours(minutes)}<span className="ml-1 text-lg text-ink-muted">h</span>
      </span>
    </Link>
  );
}

function RecentStubs({ stubs }: { stubs: Home["recent"] }) {
  return (
    <section aria-labelledby="recent-h" className="flex flex-col gap-3">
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
        <ul className="m-0 list-none border-t border-line p-0">
          {stubs.slice(0, 3).map((stub) => (
            <li key={stub.id} className="border-b border-line last:border-b-0">
              <Link href={`/me/paystubs/${stub.id}`} className="flex min-h-[64px] items-center justify-between gap-3 py-3 hover:bg-paper-alt focus-visible:bg-paper-alt focus-visible:underline">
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
  return (
    <div className="flex flex-col gap-6 px-5 pt-6 pb-7">
      <div className="flex min-h-12 items-center justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <p className="text-note m-0">{data.company_name}</p>
          <h1 className="text-title m-0 text-[28px]">Hi, {data.first_name}</h1>
        </div>
        <Link href="/me/account" aria-label="Open your account" className="flex min-h-11 min-w-11 items-center justify-center rounded-md">
          <Avatar name={data.first_name} />
        </Link>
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
      {(data.is_hourly || last) && (
        <div className="flex flex-col divide-y divide-line">
          {data.is_hourly && (
            <Hours minutes={data.minutes_this_period ?? 0} />
          )}
          {last && (
            <Link href={`/me/paystubs/${last.id}`} className="group flex flex-col gap-3 py-5 transition-colors hover:bg-paper-alt">
              <span className="flex items-center justify-between gap-3">
                <span className="text-label">Last paycheck, {formatShortDay(last.pay_date)}</span>
                <span className="inline-flex items-center gap-1.5 text-sm font-medium underline decoration-line-strong underline-offset-4 group-hover:decoration-ink">View paystub <Arrow /></span>
              </span>
              <Money cents={last.net_cents} className="text-figure text-[36px]" />
            </Link>
          )}
        </div>
      )}

      <RecentStubs stubs={data.recent} />
    </div>
  );
}
