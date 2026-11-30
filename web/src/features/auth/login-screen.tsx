"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import type { FormEvent } from "react";

import { Banner, Button, TextField } from "@/components/ui";
import { $api, apiErrorMessage } from "@/lib/api/client";

import { AuthShell } from "./auth-shell";
import { rememberNext, safeNext } from "./redirect";

const MAILPIT_URL = process.env.NEXT_PUBLIC_MAILPIT_URL ?? "http://localhost:8025";

/** /login (Main.dc.html) and its "Check your email" state (Emp-SignIn.dc.html). Passkeys are cut (D3). */
export function LoginScreen() {
  const next = safeNext(useSearchParams().get("next"));
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const requestLink = $api.useMutation("post", "/api/auth/magic-link");

  function send(address: string) {
    rememberNext(next);
    requestLink.mutate({ body: { email: address } }, { onSuccess: () => setSentTo(address) });
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const address = email.trim();
    if (address) send(address);
  }

  if (sentTo) {
    return (
      <AuthShell>
        <CheckYourEmail
          email={sentTo}
          resending={requestLink.isPending}
          resendError={requestLink.isError ? apiErrorMessage(requestLink.error) : undefined}
          onResend={() => send(sentTo)}
          onChangeEmail={() => {
            requestLink.reset();
            setSentTo(null);
          }}
        />
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <div className="flex flex-col gap-8">
        <div className="flex flex-col gap-2">
          <p className="eyebrow">Sign in</p>
          <h1 className="text-title m-0">Sign in to Forté.</h1>
          <p className="m-0 text-base text-ink-soft">There&rsquo;s no password to remember. We email you a link.</p>
        </div>

        <form onSubmit={onSubmit} className="flex flex-col gap-6">
          <TextField
            label="Work email"
            type="email"
            name="email"
            autoComplete="email"
            inputMode="email"
            required
            autoFocus
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            hint="If that email has an account, we send a link. We say the same thing either way."
            error={requestLink.isError ? apiErrorMessage(requestLink.error) : undefined}
          />
          <div>
            <Button type="submit" variant="primary" disabled={requestLink.isPending || !email.trim()}>
              {requestLink.isPending ? "Sending…" : "Email me a sign-in link"}
            </Button>
          </div>
        </form>

        <div className="flex flex-col gap-1 border-t border-line pt-6">
          <p className="m-0 text-base text-ink-soft">New to Forté?</p>
          <Link
            href="/setup"
            className="inline-flex min-h-11 items-center self-start font-bold text-ink underline underline-offset-3"
          >
            Set up your company
          </Link>
          <p className="text-note m-0">Sandbox. No real money moves.</p>
        </div>
      </div>
    </AuthShell>
  );
}

function CheckYourEmail({
  email,
  resending,
  resendError,
  onResend,
  onChangeEmail,
}: {
  email: string;
  resending: boolean;
  resendError?: string;
  onResend: () => void;
  onChangeEmail: () => void;
}) {
  // Only the dev/demo API serves the switcher, so a 200 here means "email goes to Mailpit".
  const devEnabled = $api.useQuery("get", "/api/auth/dev/users", {}, { retry: false }).isSuccess;
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-3" aria-live="polite">
        <p className="eyebrow">Sign in</p>
        <h1 className="text-title m-0">Check your email.</h1>
        <p className="text-lead m-0">
          If that email has an account, we sent a sign-in link to <span className="font-semibold break-all">{email}</span>.
        </p>
        <p className="m-0 text-base text-ink-soft">
          Open it on this device and you&rsquo;re in. The link works once and expires in 15 minutes.
        </p>
      </div>

      {resendError && (
        <Banner tone="alert" title="We couldn't send it again">
          {resendError}
        </Banner>
      )}

      {devEnabled && (
        <Banner tone="preview" title="Development">
          Email is caught locally.{" "}
          <a href={MAILPIT_URL} target="_blank" rel="noreferrer" className="font-bold text-ink underline underline-offset-3">
            Open Mailpit
          </a>{" "}
          to find the link.
        </Banner>
      )}

      <div className="flex flex-col items-start gap-3">
        <Button onClick={onResend} disabled={resending}>
          {resending ? "Sending…" : "Send it again"}
        </Button>
        <Button variant="quiet" onClick={onChangeEmail}>
          Use a different email
        </Button>
      </div>

      <p className="text-note m-0">There&rsquo;s no password to remember. Sandbox. No real money moves.</p>
    </div>
  );
}
