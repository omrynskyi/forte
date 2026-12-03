"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import type { FormEvent } from "react";

import { Banner, Button, LINK, TextField } from "@/components/ui";
import { $api, apiErrorMessage } from "@/lib/api/client";

import { AuthShell } from "./auth-shell";
import { rememberNext, safeNext } from "./redirect";

const MAILPIT_URL = process.env.NEXT_PUBLIC_MAILPIT_URL ?? "http://localhost:8025";

/** /login (Main.dc.html) and "Check your email" (Emp-SignIn.dc.html). D-12: ?next=/setup starts company signup with the same magic link. Passkeys are cut (D3). */
export function LoginScreen() {
  const next = safeNext(useSearchParams().get("next"));
  const companySetup = next === "/setup";
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  const requestLink = $api.useMutation("post", "/api/auth/magic-link");

  function send(address: string) {
    setResent(false);
    rememberNext(next);
    requestLink.mutate({ body: { email: address } }, { onSuccess: () => {
      setResent(sentTo === address);
      setSentTo(address);
    } });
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
          resent={resent}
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
          <h1 className="text-title m-0">{companySetup ? "Set up your company" : "Sign in to Forté"}</h1>
          <p className="m-0 text-base text-ink-soft">
            {companySetup
              ? "Start with your work email. We'll send a one-time link so you can set up your company."
              : "We’ll email you a one-time link. There’s no password to remember."}
          </p>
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
            hint={companySetup ? "Use the email you'll manage payroll with." : "If that email has an account, we send a link. We say the same thing either way."}
            error={requestLink.isError ? apiErrorMessage(requestLink.error) : undefined}
          />
          <div>
            <Button loading={requestLink.isPending} type="submit" variant="primary" block disabled={requestLink.isPending || !email.trim()}>
              {companySetup ? "Email me a setup link" : "Email me a sign-in link"}
            </Button>
          </div>
        </form>

        <div className="flex flex-col gap-1 border-t border-line pt-6">
          <p className="m-0 text-sm text-ink-soft">
            {companySetup ? "Already use Forté?" : "New to Forté?"}{" "}
            <Link href={companySetup ? "/login" : "/login?next=%2Fsetup"} className={LINK}>
              {companySetup ? "Sign in" : "Set up your company"}
            </Link>
          </p>
          <p className="text-note m-0">Links work once and expire after 15 minutes. Sandbox: no real money moves.</p>
        </div>
      </div>
    </AuthShell>
  );
}

function CheckYourEmail({
  email,
  resending,
  resent,
  resendError,
  onResend,
  onChangeEmail,
}: {
  email: string;
  resending: boolean;
  resent: boolean;
  resendError?: string;
  onResend: () => void;
  onChangeEmail: () => void;
}) {
  // Only the dev/demo API serves the switcher, so a 200 here means "email goes to Mailpit".
  const devEnabled = $api.useQuery("get", "/api/auth/dev/users", {}, { retry: false }).isSuccess;
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-3" aria-live="polite">
        <h1 className="text-title m-0">Check your email</h1>
        <p className="text-lead m-0">
          If that email has an account, we sent a sign-in link to <span className="font-medium text-ink break-all">{email}</span>.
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
          <a href={MAILPIT_URL} target="_blank" rel="noreferrer" className={LINK}>
            Open Mailpit
          </a>{" "}
          to find the link.
        </Banner>
      )}

      <div className="flex flex-col items-start gap-3">
        <Button onClick={onResend} loading={resending}>
          Send it again
        </Button>
        <p role="status" className={resent ? "text-note m-0" : "sr-only"}>{resent ? "Another link requested. Check your inbox." : ""}</p>
        <Button variant="quiet" disabled={resending} onClick={onChangeEmail}>
          Use a different email
        </Button>
      </div>

      <p className="text-note m-0">There&rsquo;s no password to remember. Sandbox. No real money moves.</p>
    </div>
  );
}
