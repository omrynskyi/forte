"use client";
/** Tab 1 of History: every payroll run, newest pay date first (GET /api/runs, REP-1). */
import Link from "next/link";

import { EmptyState, ErrorState, LINK, LoadingState } from "@/components/ui";
import { $api } from "@/lib/api/client";

import { RunTable } from "../runs/run-table";

export function RunsTab() {
  const query = $api.useQuery("get", "/api/runs", {});

  if (query.isPending) return <LoadingState layout="table" label="Loading payroll" />;
  if (query.error || !query.data) {
    return <ErrorState error={query.error} title="We couldn't load payroll" onRetry={() => void query.refetch()} />;
  }
  if (query.data.length === 0) {
    return (
      <EmptyState title="No payroll yet">
        Once you start a payroll it&apos;s listed here, and it stays here after it&apos;s paid.{" "}
        <Link href="/payroll" className={LINK}>
          Go to payroll
        </Link>
      </EmptyState>
    );
  }
  return <RunTable runs={query.data} />;
}
