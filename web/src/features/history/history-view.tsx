"use client";
/**
 * History and audit (C-11, design: Admin-History): payroll history and the audit trail in one
 * place, as two tabs kept in the URL (`?tab=runs|audit`) so a link lands on the right one.
 * Admins see both; Payroll Managers get the same page with only their own audit entries (the API
 * narrows it). The page is an exception to "/admin is Admin-only"; see staff-nav.ts.
 */
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useRef } from "react";

import { LoadingState, PageHeader, cx } from "@/components/ui";
import { useMe } from "@/lib/session";

import { AuditTab } from "./audit-tab";
import { nextTab, parseTab, TABS, tabHref, type HistoryTab } from "./helpers";
import { RunsTab } from "./runs-tab";

export function HistoryView() {
  // useSearchParams() needs a Suspense boundary (web/AGENTS.md).
  return (
    <Suspense fallback={<LoadingState label="Loading" />}>
      <History />
    </Suspense>
  );
}

function History() {
  const router = useRouter();
  const params = useSearchParams();
  const role = useMe().data?.membership?.role;
  const isManager = role === "payroll_manager";
  const tab = parseTab(params.get("tab"), role);
  const refs = useRef<Partial<Record<HistoryTab, HTMLButtonElement | null>>>({});

  function select(next: HistoryTab, focus = false) {
    router.replace(tabHref(next), { scroll: false });
    if (focus) refs.current[next]?.focus();
  }

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-10">
      <PageHeader
        eyebrow="History and audit"
        title="Every run, every change"
        lead={
          isManager
            ? "Payroll runs, and the changes you made. Past payrolls stay exactly as they were approved."
            : "Past payrolls stay exactly as they were approved. Corrections show up as their own runs."
        }
      />

      <div className="flex flex-col gap-8">
        <div role="tablist" aria-label="History and audit" className="flex gap-1 border-b-2 border-line">
          {TABS.map((t) => {
            const on = t.id === tab;
            return (
              <button
                key={t.id}
                ref={(el) => {
                  refs.current[t.id] = el;
                }}
                type="button"
                role="tab"
                id={`history-tab-${t.id}`}
                aria-selected={on}
                aria-controls={`history-panel-${t.id}`}
                tabIndex={on ? 0 : -1}
                onClick={() => select(t.id)}
                onKeyDown={(e) => {
                  const next = nextTab(tab, e.key);
                  if (next) {
                    e.preventDefault();
                    select(next, true);
                  }
                }}
                className={cx(
                  "-mb-0.5 min-h-11 border-b-2 px-4 text-base transition-colors",
                  on ? "border-ink font-bold text-ink" : "border-transparent text-ink-soft hover:text-ink",
                )}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        <div role="tabpanel" id={`history-panel-${tab}`} aria-labelledby={`history-tab-${tab}`} tabIndex={0}>
          {tab === "runs" ? <RunsTab /> : <AuditTab ownOnly={isManager} />}
        </div>
      </div>
    </div>
  );
}
