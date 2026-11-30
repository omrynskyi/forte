"use client";
/**
 * History (C-11, v2 canvas "Audit log" / "Payroll history"): payroll history and the audit trail in one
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
    <div className="flex flex-col gap-8">
      <PageHeader
        title="History"
        lead={
          isManager
            ? "Every payroll, and every change you made. Entries can't be edited or deleted."
            : "Every payroll, and every change to pay, bank details, roles and approvals. Entries can't be edited or deleted."
        }
      />

      <div className="flex flex-col gap-6">
        <div role="tablist" aria-label="History" className="flex gap-6 border-b border-line">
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
                  "-mb-px min-h-11 border-b-2 text-[15px] font-medium transition-colors",
                  on ? "border-ink text-ink" : "border-transparent text-ink-muted hover:text-ink",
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
