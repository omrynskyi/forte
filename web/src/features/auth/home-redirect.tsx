"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { ErrorState, LoadingState } from "@/components/ui";
import { apiErrorCode } from "@/lib/api/client";
import { homePathFor, useMe } from "@/lib/session";

/** `/`: signed in -> your home screen; signed out -> /login. */
export function HomeRedirect() {
  const router = useRouter();
  const me = useMe();
  const signedOut = me.isError && apiErrorCode(me.error) === "unauthorized";

  useEffect(() => {
    if (me.data) router.replace(homePathFor(me.data));
    else if (signedOut) router.replace("/login");
  }, [me.data, signedOut, router]);

  if (me.isError && !signedOut) return <ErrorState error={me.error} onRetry={() => me.refetch()} />;
  return <LoadingState label="Loading" />;
}
