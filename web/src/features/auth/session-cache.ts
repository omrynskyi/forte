import type { QueryClient } from "@tanstack/react-query";

import { $api } from "@/lib/api/client";
import type { Me } from "@/lib/session";

/**
 * Call right after a successful sign-in (magic link or dev switcher). Drops anything cached for the
 * previous user, then seeds `/api/auth/me` with the response we already have, so the next screen's
 * `useMe()` is instantly the new user, not the old one.
 */
export function startSession(queryClient: QueryClient, me: Me): void {
  queryClient.clear();
  queryClient.setQueryData($api.queryOptions("get", "/api/auth/me", {}).queryKey, me);
}
