"use client";

// Task D-02: Emp-Home (docs/design/screens/Emp-Home.dc.html). No "Clock in" button or
// "You're not clocked in" (cut, see docs/DESIGN_NOTES.md): hours are entered on /me/hours.
import Link from "next/link";
import type { ReactNode } from "react";

import { Banner, Card, ErrorState, LoadingState, Money } from "@/components/ui";
import { $api } from "@/lib/api/client";
import type { Schemas } from "@/lib/api/client";
import { formatHours } from "@/lib/money";

import { formatLongDay, formatPayDay, formatShortDay } from "./dates";

type Home = Schemas["HomeOut"];

function Arrow() {
  return (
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
      <path d="M5 12h14" />
      <path d="M13 6l6 6-6 6" />
    </svg>
  );
}

function ArrowLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex min-h-11 items-center gap-2 self-start font-bold underline underline-offset-3"
    >
      {children}
      <Arrow />
    </Link>
  );
}

function NextPayCard({ home }: { home: Home }) {
  const { upcoming } = home;
  const payDate = upcoming?.pay_date ?? home.next_pay_date;
  return (
    <>
      <section className="tile-gradient flex flex-col gap-2 rounded-lg p-6">
        <p className="m-0 text-xs leading-4 tracking-[0.12em] text-on-tile-soft uppercase">
          {payDate ? `Pay on ${formatPayDay(payDate)}` : "Next pay"}
        </p>
        {upcoming ? (
          <>
            <div className="font-display text-[44px] leading-[48px] font-semibold tracking-[-0.02em] min-[360px]:text-[56px] min-[360px]:leading-[60px]">
              <Money cents={upcoming.net_cents} />
            </div>
            <p className="m-0 text-sm leading-5 text-on-tile-soft">
              You take home. This is a preview. It becomes final once payroll is approved.
            </p>
          </>
        ) : (
          <>
            <p className="font-display m-0 text-[28px] leading-8 font-medium">Not ready yet</p>
            <p className="m-0 text-sm leading-5 text-on-tile-soft">
              {payDate
                ? "Your pay preview shows up here once payroll is submitted for this pay date."
                : "Your next pay date isn't set yet. It shows up here once your company schedules payroll."}
            </p>
          </>
        )}
      </section>
      {upcoming && <ArrowLink href={`/me/paystubs/${upcoming.id}`}>See how it adds up</ArrowLink>}
    </>
  );
}

function HoursCard({ minutes }: { minutes: number }) {
  return (
    <Card eyebrow="Hours this pay period">
      <p className="m-0 mb-4">
        <strong className="num text-ink">{formatHours(minutes)} hours</strong> so far.
      </p>
      <ArrowLink href="/me/hours">Add or review hours</ArrowLink>
    </Card>
  );
}

function RecentStubs({ stubs }: { stubs: Home["recent"] }) {
  return (
    <section className="flex flex-col">
      <h2 className="font-display m-0 mb-1 border-b-2 border-ink pb-3 text-xl leading-6 font-medium">Recent paystubs</h2>
      {stubs.length === 0 ? (
        <p className="m-0 py-3 text-base text-ink-soft">Your paystubs show up here after your first payday.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">
          {stubs.slice(0, 3).map((stub) => (
            <li key={stub.id} className="border-b border-line">
              <Link
                href={`/me/paystubs/${stub.id}`}
                className="flex min-h-11 items-baseline justify-between gap-4 py-3"
              >
                <span>{formatShortDay(stub.pay_date)}</span>
                <Money cents={stub.net_cents} />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Link href="/me/paystubs" className="mt-2 inline-flex min-h-11 items-center self-start font-semibold underline underline-offset-3">
        All paystubs
      </Link>
    </section>
  );
}

export function EmployeeHome() {
  const home = $api.useQuery("get", "/api/me/home", {}, { staleTime: 30_000 });

  if (home.isPending) return <LoadingState label="Loading your pay" />;
  if (home.isError) {
    return (
      <div className="p-6">
        <ErrorState error={home.error} onRetry={() => home.refetch()} level={1} />
      </div>
    );
  }

  const data = home.data;
  return (
    <div className="flex flex-col gap-6 px-6 pt-8 pb-6">
      <div className="flex flex-col gap-1">
        <p className="eyebrow">{formatLongDay(new Date())}</p>
        <h1 className="text-title m-0">Hi, {data.first_name}.</h1>
        <p className="text-note m-0">{data.company_name}</p>
      </div>

      {!data.onboarding_complete && (
        <Banner tone="warning" title="Finish setting up">
          We need a few details before your first paycheck.{" "}
          <Link href="/me/onboarding/address" className="font-semibold underline underline-offset-3">
            Continue setup
          </Link>
        </Banner>
      )}

      <NextPayCard home={data} />

      {data.is_hourly && <HoursCard minutes={data.minutes_this_period ?? 0} />}

      <RecentStubs stubs={data.recent} />
    </div>
  );
}
