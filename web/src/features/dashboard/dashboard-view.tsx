"use client";
/**
 * Admin home (C-03, RUN-6, design: Admin-Home). Reads GET /api/dashboard and re-reads it every
 * 30 s and when the window regains focus, so the run card and banners never go stale while the tab
 * sits open. The countdown ticks locally from the API's cutoff_at / server_time (D28 colors live in
 * <Countdown>). Pure copy and decisions are in ./helpers.ts.
 */
import Link from "next/link";
import type { ReactNode } from "react";

import { Countdown } from "@/components/countdown";
import { Banner, Card, ErrorState, Money, PageHeader, RunStateTracker } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { $api } from "@/lib/api/client";
import type { Schemas } from "@/lib/api/client";
import { formatCutoff } from "../runs/run-format";

import {
  atRiskBanner,
  DASHBOARD_REFETCH,
  formatWhen,
  isHandled,
  netPaySummary,
  notReadyLines,
  pageLead,
  pageTitle,
  runCta,
  runStateNote,
  setupBanner,
  timesheetSummary,
} from "./helpers";

type Dashboard = Schemas["DashboardOut"];

const LINK = "font-bold underline underline-offset-3 hover:decoration-2";

/** A link that looks like <Button> (Button itself renders a <button>, which can't navigate). */
function LinkButton({ href, primary, children }: { href: string; primary?: boolean; children: ReactNode }) {
  return (
    <Link
      href={href}
      className={cx(
        "inline-flex h-11 items-center justify-center self-start rounded-full border-2 border-ink px-6 text-base font-semibold transition-colors",
        primary ? "bg-ink text-on-ink hover:border-ink-soft hover:bg-ink-soft" : "bg-transparent text-ink hover:bg-paper-alt",
      )}
    >
      {children}
    </Link>
  );
}

export function AdminHome() {
  const query = $api.useQuery("get", "/api/dashboard", {}, DASHBOARD_REFETCH);
  const { data, error, isPending } = query;
  const retry = () => void query.refetch();

  if (isPending) return <DashboardSkeleton />;
  // Keep showing the last good data if a background refresh fails; only a first-load error replaces the page.
  if (error && !data) {
    return <ErrorState error={error} onRetry={retry} title="We couldn't load your home page" />;
  }
  return <DashboardBody d={data} />;
}

function DashboardBody({ d }: { d: Dashboard }) {
  const risk = atRiskBanner(d);
  const setup = setupBanner(d);
  return (
    <div className="flex flex-col gap-12">
      <PageHeader eyebrow="Home" title={pageTitle(d)} lead={pageLead(d)} />

      {(risk || setup) && (
        <div className="flex flex-col gap-4">
          {risk && (
            <Banner tone="alert" title={risk.title}>
              <p className="m-0">{risk.body}</p>
              <p className="m-0 mt-2">
                <Link href={runCta(d.current_run).href} className={LINK}>
                  {runCta(d.current_run).label === "Create run" ? "Go to payroll" : "Open the run"}
                </Link>
              </p>
            </Banner>
          )}
          {setup && (
            <Banner tone="warning" title={setup.title}>
              <p className="m-0">{setup.body}</p>
              <p className="m-0 mt-2">
                <Link href="/admin/setup" className={LINK}>
                  Finish setup
                </Link>
              </p>
            </Banner>
          )}
        </div>
      )}

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(320px,100%),1fr))] gap-6">
        <CountdownTile d={d} />
        <RunCard d={d} />
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(240px,100%),1fr))] gap-6">
        <NetPayCard d={d} />
        <TimesheetsCard d={d} />
        <NotReadyCard d={d} />
      </div>

      <RecentActivity items={d.recent_activity} />
    </div>
  );
}

function CountdownTile({ d }: { d: Dashboard }) {
  if (!d.cutoff_at) {
    return (
      <Card eyebrow="Cutoff" title="No cutoff to watch">
        <p className="m-0">Once a pay period is open, the time left to approve shows here.</p>
      </Card>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {/* Re-keyed on every refetch so the tile re-measures the clock offset against the fresh server time. */}
      <Countdown
        key={d.server_time}
        cutoffAt={d.cutoff_at}
        serverTime={d.server_time}
        approved={isHandled(d.current_run?.state)}
        className="flex-1 justify-between"
      />
      <p className="text-note m-0">Approve by {formatCutoff(d.cutoff_at)}.</p>
    </div>
  );
}

function RunCard({ d }: { d: Dashboard }) {
  const run = d.current_run;
  const live = run && run.state !== "cancelled" ? run : null;
  const cta = runCta(run);
  return (
    <Card tone="raised" eyebrow="Where this run is">
      {live ? <RunStateTracker state={live.state} /> : null}
      <p className="text-note m-0 mt-2">{runStateNote(run, formatWhen)}</p>
      <div className="mt-4 flex">
        <LinkButton href={cta.href} primary={cta.label !== "View"}>
          {cta.label}
        </LinkButton>
      </div>
    </Card>
  );
}

function NetPayCard({ d }: { d: Dashboard }) {
  const net = netPaySummary(d.current_run);
  return (
    <Card eyebrow="Net pay to your team">
      {net ? (
        <>
          <Money cents={net.cents} className="text-figure block text-ink" />
          <p className="text-note m-0 mt-2">{net.note}</p>
        </>
      ) : (
        <p className="m-0">No total yet. Create the run to see what your team takes home.</p>
      )}
    </Card>
  );
}

function TimesheetsCard({ d }: { d: Dashboard }) {
  const sum = timesheetSummary(d.timesheets);
  return (
    <Card eyebrow="Timesheets">
      <p className="m-0">{sum.text}</p>
      <Link href="/timesheets" className={cx(LINK, "text-sm")}>
        {sum.tone === "waiting" ? "Review timesheets" : "See timesheets"}
      </Link>
    </Card>
  );
}

function NotReadyCard({ d }: { d: Dashboard }) {
  const { lines, more } = notReadyLines(d.not_ready);
  return (
    <Card eyebrow="Onboarding">
      {d.not_ready.length === 0 ? (
        <p className="m-0">Everyone on the team is ready to be paid.</p>
      ) : (
        <>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {more > 0 && <p className="text-note m-0">And {more} more.</p>}
        </>
      )}
      <Link href="/employees" className={cx(LINK, "text-sm")}>
        {d.not_ready.length === 0 ? "See your team" : "Open your team"}
      </Link>
    </Card>
  );
}

function RecentActivity({ items }: { items: Dashboard["recent_activity"] }) {
  return (
    <section aria-labelledby="recent-activity" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 border-b-2 border-ink pb-3">
        <h2 id="recent-activity" className="text-heading m-0">
          Recent activity
        </h2>
        <Link href="/admin/history" className={cx(LINK, "text-sm")}>
          See the full history
        </Link>
      </div>
      {items.length === 0 ? (
        <p className="m-0 py-4 text-base text-ink-soft">Nothing has happened yet. Changes to pay, people and payroll show up here.</p>
      ) : (
        <ul className="m-0 list-none p-0">
          {items.map((a) => (
            <li
              key={a.id}
              className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 border-b border-line py-4"
            >
              <span>{a.summary}</span>
              <span className="text-note num">{formatWhen(a.created_at)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Same grid as the loaded page so nothing jumps when the data arrives. */
function DashboardSkeleton() {
  const block = "animate-pulse rounded-md bg-paper-alt";
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-12">
      <span className="sr-only">Loading your home page…</span>
      <div aria-hidden className="flex flex-col gap-3">
        <div className="h-4 w-16 animate-pulse rounded bg-paper-alt" />
        <div className="h-10 w-80 max-w-full animate-pulse rounded bg-paper-alt" />
        <div className="h-7 w-[32rem] max-w-full animate-pulse rounded bg-paper-alt" />
      </div>
      <div aria-hidden className="grid grid-cols-[repeat(auto-fit,minmax(min(320px,100%),1fr))] gap-6">
        <div className={cx(block, "h-44")} />
        <div className={cx(block, "h-44")} />
      </div>
      <div aria-hidden className="grid grid-cols-[repeat(auto-fit,minmax(min(240px,100%),1fr))] gap-6">
        <div className={cx(block, "h-32")} />
        <div className={cx(block, "h-32")} />
        <div className={cx(block, "h-32")} />
      </div>
      <div aria-hidden className={cx(block, "h-48")} />
    </div>
  );
}
