"use client";

// D-05: Emp-Paystubs (docs/design/screens/Emp-Paystubs.dc.html). GET /api/me/paystubs already
// returns previews first; sortStubs() keeps that true even if the API order changes.
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui";
import { $api } from "@/lib/api/client";

import { PaystubCard } from "./paystub-card";
import { sortStubs } from "./paystub-logic";

export function PaystubList() {
  const stubs = $api.useQuery("get", "/api/me/paystubs", {}, { staleTime: 30_000 });

  return (
    <div className="flex flex-col gap-8 px-6 pt-8 pb-6">
      <div className="flex flex-col gap-2">
        <p className="eyebrow">Paystubs</p>
        <h1 className="text-title m-0">Your pay, explained.</h1>
      </div>

      {stubs.isPending ? (
        <LoadingState label="Loading your paystubs" />
      ) : stubs.isError ? (
        <ErrorState error={stubs.error} onRetry={() => stubs.refetch()} title="We couldn't load your paystubs" level={2} />
      ) : stubs.data.length === 0 ? (
        <EmptyState title="No paystubs yet" level={2}>
          Your first paystub shows up here once payroll is submitted for your pay date. You can read how every
          dollar was figured.
        </EmptyState>
      ) : (
        <ul aria-label="Paystubs" className="m-0 flex list-none flex-col p-0">
          {sortStubs(stubs.data).map((stub, i) => (
            <PaystubCard key={stub.id} stub={stub} first={i === 0} />
          ))}
        </ul>
      )}

      <Card eyebrow="Tax forms" title="Your W-2" level={2}>
        W-2s are not available in this demo.
      </Card>
    </div>
  );
}
