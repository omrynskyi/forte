"use client";
/**
 * Admin home (C-03, RUN-6, v2 canvas "Admin home"). Reads GET /api/dashboard and re-reads it every
 * 30 s and when the window regains focus, so the run card and banners never go stale while the tab
 * sits open. The countdown ticks locally from the API's cutoff_at / server_time (D28 states live in
 * <Countdown>). Pure copy and decisions are in ./helpers.ts.
 *
 * Layout: title + quiet work-period/payday metadata; then one run card (status, total, track, the one
 * action) beside the countdown and "Needs attention"; then recent activity.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { liveRunId } from "../runs/run-format";
import { useState } from "react";

import { Countdown } from "@/components/countdown";
import { Banner, Card, Chevron, ErrorState, LINK, LinkButton, Money, PageHeader, RunStateTracker, Tag } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { $api } from "@/lib/api/client";
import type { Schemas } from "@/lib/api/client";
import { scheduleDay, scheduleRange, pacificDeadline } from "../schedule/dates";

import {
  atRiskBanner,
  DASHBOARD_REFETCH,
  formatRelative,
  formatWhen,
  isHandled,
  notReadyLine,
  pageTitle,
  runCta,
  runFigures,
  runStateNote,
  runStatusTitle,
  setupBanner,
  timesheetSummary,
  type Lead,
} from "./helpers";

type Dashboard = Schemas["DashboardOut"];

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

export function LeadText({ lead }: { lead: Lead }) {
  return (
    <>
      {lead.before}
      {lead.fact && <strong className="font-medium text-ink">{lead.fact}</strong>}
      {lead.after}
    </>
  );
}

function DashboardBody({ d }: { d: Dashboard }) {
  const router = useRouter();
  const periods = $api.useQuery("get", "/api/pay-periods");
  const available = periods.data?.filter((p) => p.id === d.next_period?.id || liveRunId(p)).sort((a, b) => b.start_date.localeCompare(a.start_date)) ?? [];
  const risk = atRiskBanner(d);
  const setup = setupBanner(d);
  return (
    <div className="flex flex-col gap-10">
      <PageHeader title={pageTitle(d)} lead={d.next_period && <dl className="m-0 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm" aria-label="Payroll schedule">
        <div className="flex flex-wrap items-baseline gap-1.5"><dt className="text-ink-muted">Work period</dt><dd className="m-0 text-ink"><button type="button" popoverTarget="work-period-options" aria-label="Choose work period" onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const menu = document.getElementById("work-period-options");
          if (menu) { menu.style.left = `${Math.max(16, Math.min(rect.left, window.innerWidth - 272))}px`; menu.style.top = `${rect.bottom + 4}px`; }
        }} className="inline-flex cursor-pointer items-center gap-1 rounded-sm border-0 bg-transparent p-0 text-sm text-ink hover:text-ink-soft focus-visible:outline-2 focus-visible:outline-offset-4">
          {scheduleRange(d.next_period.start_date, d.next_period.end_date)}<svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 9 6 6 6-6" /></svg>
        </button>
        <div id="work-period-options" popover="auto" aria-label="Work periods" className="m-0 w-64 max-w-[calc(100vw-2rem)] rounded-sm border border-line bg-card p-1 text-ink" style={{ inset: "auto", top: 0, left: 0 }} onToggle={(event) => { if (event.newState === "open") event.currentTarget.querySelector<HTMLButtonElement>('[aria-current="true"], button')?.focus(); }} onKeyDown={(event) => {
          if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
          const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
          const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
          const nextIndex = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
          event.preventDefault(); buttons[nextIndex]?.focus();
        }}>
          <div className="max-h-72 overflow-y-auto">
          {(available).map((p) => <button type="button" key={p.id} aria-current={p.id === d.next_period?.id ? "true" : undefined} className="flex min-h-9 w-full items-center justify-between gap-3 rounded-sm border-0 bg-transparent px-2 py-1.5 text-left text-sm text-ink hover:bg-paper-alt focus-visible:bg-paper-alt focus-visible:outline-2 focus-visible:outline-offset-[-2px]" onClick={(event) => {
            if (liveRunId(p)) router.push(`/payroll/runs/${liveRunId(p)}`);
            event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
          }}>
            <span>{scheduleRange(p.start_date, p.end_date)}<span className="text-note ml-1.5">{p.end_date.slice(0, 4)}</span></span>
            <span className="text-note shrink-0">{p.id === d.next_period?.id ? "Viewing" : p.regular_run_state ? p.regular_run_state.charAt(0).toUpperCase() + p.regular_run_state.slice(1) : "Not started"}</span>
          </button>)}
          </div>
        </div></dd></div>
        <div className="flex flex-wrap items-baseline gap-1.5"><dt className="text-ink-muted">Payday</dt><dd className="m-0 text-ink">{scheduleDay(d.next_period.pay_date)}</dd></div>
      </dl>} />

      {(risk || setup) && (
        <div className="flex flex-col gap-3">
          {risk && (
            <Banner tone="alert" title={risk.title}>
              <p className="m-0">{risk.body}</p>
              <p className="m-0 mt-2">
                <Link href={runCta(d.current_run).href} className={LINK}>
                  {runCta(d.current_run).label === "Start payroll" ? "Go to payroll" : "Open the payroll"}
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

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <RunCard d={d} />
        <div className="flex min-w-0 flex-col gap-6">
          <CountdownTile d={d} />
          <NeedsAttention d={d} />
        </div>
      </div>

      <RecentActivity items={d.recent_activity} serverTime={d.server_time} />
    </div>
  );
}

function RunCard({ d }: { d: Dashboard }) {
  const run = d.current_run;
  const live = run && run.state !== "cancelled" ? run : null;
  const cta = runCta(run);
  const fig = runFigures(run);
  const waiting = live?.state === "submitted";
  return (
    <Card className="gap-7 p-7" level={2}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="text-heading m-0">{runStatusTitle(run)}</h2>
        {waiting && <Tag tone="solid">Waiting for you</Tag>}
      </div>

      {fig ? (
        <>
          <div className="flex flex-col gap-1.5">
            <p className="text-note m-0">Total cost to the company</p>
            <Money cents={fig.cost} className="text-figure-xl block" />
          </div>
          <dl className="m-0 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Figure label="Take-home pay" cents={fig.net} />
            <Figure label="Withheld from pay" cents={fig.withheld} />
            <Figure label="Employer taxes" cents={fig.employerTaxes} />
          </dl>
        </>
      ) : (
        <p className="m-0 max-w-[52ch] text-[15px] text-ink-soft">
          Start the payroll for this period. Forté pulls in pay rates and approved hours, then a Payroll Manager checks it
          and sends it to you to approve.
        </p>
      )}

      {live && <RunStateTracker state={live.state} />}

      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-line pt-5">
        <p className="text-note m-0 flex-[1_1_16rem]">{runStateNote(run, formatWhen)}</p>
        <LinkButton href={cta.href} variant={cta.label === "Open payroll" ? "secondary" : "primary"}>
          {cta.label}
        </LinkButton>
      </div>
    </Card>
  );
}

function Figure({ label, cents }: { label: string; cents: number }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-note">{label}</dt>
      <dd className="m-0 text-total">
        <Money cents={cents} />
      </dd>
    </div>
  );
}

function CountdownTile({ d }: { d: Dashboard }) {
  if (!d.cutoff_at) return null;
  return (
    // Re-keyed on every refetch so the tile re-measures the clock offset against the fresh server time.
    <Countdown key={d.server_time} cutoffAt={d.cutoff_at} serverTime={d.server_time} approved={isHandled(d.current_run?.state)}>Approve by {d.cutoff_at && scheduleDay(pacificDeadline(d.cutoff_at).day)} · {d.cutoff_at && pacificDeadline(d.cutoff_at).time}</Countdown>
  );
}

type Attention = { key: string; href: string; title: string; detail?: string };

function NeedsAttention({ d }: { d: Dashboard }) {
  const items: Attention[] = [];
  const sheets = timesheetSummary(d.timesheets);
  if (sheets.tone === "waiting") {
    items.push({ key: "sheets", href: "/timesheets", title: "Review timesheets", detail: sheets.text });
  }
  const notReady = notReadyLine(d.not_ready);
  if (notReady) {
    items.push({ key: "ready", href: "/employees", title: notReady, detail: "They're left out until they finish onboarding." });
  }

  return (
    <Card className="gap-1" level={2}>
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 className="text-subtitle m-0">Needs attention</h2>
        {items.length > 0 && <span className="num text-sm font-medium text-ink">{items.length}</span>}
      </div>
      {items.length === 0 ? (
        <p className="m-0 text-[15px] text-ink-soft">Nothing right now. Timesheets are approved and everyone can be paid.</p>
      ) : (
        <ul className="m-0 list-none p-0">
          {items.map((it) => (
            <li key={it.key} className="border-b border-line last:border-b-0">
              <Link href={it.href} className="group flex items-center justify-between gap-3 py-3">
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-[15px] font-medium text-ink group-hover:underline group-hover:underline-offset-4">{it.title}</span>
                  {it.detail && <span className="text-note">{it.detail}</span>}
                </span>
                <Chevron />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function RecentActivity({ items, serverTime }: { items: Dashboard["recent_activity"]; serverTime: string }) {
  // Relative to the server's clock, captured once, so "2 min ago" doesn't depend on the laptop's clock.
  const [now] = useState(() => Date.parse(serverTime));
  return (
    <Card className="gap-2" level={2}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
        <h2 className="text-subtitle m-0">Recent activity</h2>
        <Link href="/admin/history?tab=audit" className={cx(LINK, "text-sm")}>
          See the full history
        </Link>
      </div>
      {items.length === 0 ? (
        <p className="m-0 py-2 text-[15px] text-ink-soft">Nothing has happened yet. Changes to pay, people and payroll show up here.</p>
      ) : (
        <ul className="m-0 list-none p-0">
          {items.map((a) => (
            <li key={a.id} className="flex items-baseline justify-between gap-6 border-b border-line py-3 text-sm text-ink-soft last:border-b-0">
              <span>{a.summary}</span>
              <time dateTime={a.created_at} title={formatWhen(a.created_at)} className="text-note shrink-0 whitespace-nowrap">
                {formatRelative(a.created_at, now)}
              </time>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Same grid as the loaded page so nothing jumps when the data arrives. */
function DashboardSkeleton() {
  const block = "animate-pulse rounded-lg bg-paper-alt";
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-10">
      <span className="sr-only">Loading your home page…</span>
      <div aria-hidden className="flex flex-col gap-3">
        <div className="h-9 w-80 max-w-full animate-pulse rounded-sm bg-paper-alt" />
        <div className="h-6 w-[28rem] max-w-full animate-pulse rounded-sm bg-paper-alt" />
      </div>
      <div aria-hidden className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className={cx(block, "h-96")} />
        <div className="flex flex-col gap-6">
          <div className={cx(block, "h-40")} />
          <div className={cx(block, "h-40")} />
        </div>
      </div>
      <div aria-hidden className={cx(block, "h-56")} />
    </div>
  );
}
