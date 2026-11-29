import type { QueryClient } from "@tanstack/react-query";

// $api query keys are ["get", "<path>", init]. A run change also moves the pay-period list, the
// dashboard countdown, and (submit / return to draft lock and unlock hours) the timesheets.
const AFFECTED = ["/api/runs", "/api/pay-periods", "/api/dashboard", "/api/timesheets"];

/** Refetch everything a run change can affect. Call after every run mutation, success or not. */
export function invalidateRunQueries(queryClient: QueryClient) {
  return queryClient.invalidateQueries({
    predicate: (q) => {
      const path = q.queryKey[1];
      return typeof path === "string" && AFFECTED.some((p) => path.startsWith(p));
    },
  });
}
