"use client";

// D-05: Paystubs (v2 canvas "Pay list"). GET /api/me/paystubs already returns previews first;
// sortStubs() keeps that true even if the API order changes. The title is the tab's name (EP1).
import { EmptyState, ErrorState, LoadingState } from "@/components/ui";
import { $api } from "@/lib/api/client";

import { PaystubCard } from "./paystub-card";
import { sortStubs } from "./paystub-logic";

export function PaystubList() {
  const stubs = $api.useQuery("get", "/api/me/paystubs", {}, { staleTime: 30_000 });

  return (
    <div className="flex flex-col gap-6 px-5 pt-6 pb-7">
      <h1 className="text-title m-0 text-[28px]">Paystubs</h1>

      {stubs.isPending ? (
        <LoadingState layout="list" label="Loading your paystubs" />
      ) : stubs.isError ? (
        <ErrorState error={stubs.error} onRetry={() => stubs.refetch()} title="We couldn't load your paystubs" level={2} />
      ) : stubs.data.length === 0 ? (
        <EmptyState title="No paystubs yet" level={2}>
          Your first paystub shows up here once payroll is submitted for your pay date. You can read how every dollar was
          figured.
        </EmptyState>
      ) : (
        <ul aria-label="Paystubs" className="m-0 list-none overflow-hidden rounded-lg border border-line bg-card p-0">
          {sortStubs(stubs.data).map((stub) => (
            <PaystubCard key={stub.id} stub={stub} />
          ))}
        </ul>
      )}

      <p className="text-note m-0">
        Your paystubs stay here even if you leave, with read-only access. W-2 tax forms aren&apos;t available in this demo.
      </p>
    </div>
  );
}
