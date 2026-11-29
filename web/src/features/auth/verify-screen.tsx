"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import { Banner, Button, LoadingState } from "@/components/ui";
import { apiErrorCode, apiErrorMessage, fetchClient } from "@/lib/api/client";
import { homePathFor, type Me } from "@/lib/session";

import { AuthShell } from "./auth-shell";
import { loginHref, safeNext, takeRememberedNext } from "./redirect";
import { startSession } from "./session-cache";

type Outcome = { ok: true; me: Me } | { ok: false; error: unknown };

/**
 * The token is single use, and React StrictMode (dev) runs effects twice. Keying the request by
 * token at module level means the second run shares the first run's promise instead of sending a
 * second POST that would come back `link_used`.
 */
const attempts = new Map<string, Promise<Outcome>>();

function verifyOnce(token: string): Promise<Outcome> {
  let attempt = attempts.get(token);
  if (!attempt) {
    attempt = fetchClient
      .POST("/api/auth/verify", { body: { token } })
      .then(({ data, error }): Outcome => (data ? { ok: true, me: data } : { ok: false, error }))
      .catch((error: unknown): Outcome => ({ ok: false, error }));
    attempts.set(token, attempt);
  }
  return attempt;
}

function failureCopy(error: unknown): { title: string; body: string } {
  switch (apiErrorCode(error)) {
    case "link_used":
      return { title: "That link was already used.", body: "Sign-in links work once. Send yourself a new one." };
    case "link_expired":
      return { title: "That link has expired.", body: "Sign-in links last 15 minutes. Send yourself a new one." };
    case "link_invalid":
      return { title: "That link isn't valid.", body: "It may be cut off or copied wrong. Send yourself a new one." };
    default:
      return {
        title: "We couldn't sign you in.",
        body: apiErrorMessage(error, "Something went wrong. Send yourself a new link."),
      };
  }
}

/** /auth/verify: posts the emailed token once, then routes to `next` or the role's home. */
export function VerifyScreen() {
  const params = useSearchParams();
  const token = params.get("token");
  const nextParam = safeNext(params.get("next"));
  const router = useRouter();
  const queryClient = useQueryClient();
  const [failure, setFailure] = useState<unknown>(null);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    verifyOnce(token).then((outcome) => {
      if (cancelled) return;
      if (!outcome.ok) {
        setFailure(outcome.error ?? new Error("verify failed"));
        return;
      }
      startSession(queryClient, outcome.me);
      router.replace(nextParam ?? takeRememberedNext() ?? homePathFor(outcome.me));
    });
    return () => {
      cancelled = true;
    };
  }, [token, nextParam, queryClient, router]);

  if (!token || failure) {
    const { title, body } = token
      ? failureCopy(failure)
      : {
          title: "That link is missing its token.",
          body: "Open the link from your email again, or send yourself a new one.",
        };
    return (
      <AuthShell>
        <div className="flex flex-col gap-8">
          <div className="flex flex-col gap-3">
            <p className="eyebrow">Sign in</p>
            <h1 className="text-title m-0">{title}</h1>
            <Banner tone="alert">{body}</Banner>
          </div>
          <div>
            <Link href={loginHref(nextParam)} className="inline-block">
              <Button variant="primary" tabIndex={-1}>
                Send a new link
              </Button>
            </Link>
          </div>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <div className="flex flex-col gap-3">
        <p className="eyebrow">Sign in</p>
        <h1 className="text-title m-0">Signing you in.</h1>
        <LoadingState label="Checking your link" />
      </div>
    </AuthShell>
  );
}
