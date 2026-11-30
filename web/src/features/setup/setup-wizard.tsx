"use client";
/**
 * Company setup wizard (C-02, Journey 1, design: Admin-Setup). One component for both routes:
 *  - `/setup` (variant "public"): a brand new Admin with no company yet, or one finishing setup.
 *    Signed out -> /login; anyone who isn't an active Admin -> their own home.
 *  - `/admin/setup` (variant "staff"): inside the staff shell, which already guards the route.
 * Four steps (step 5, YTD import, is cut by D3). Progress comes from the API's `setup` checklist, so
 * a returning Admin resumes at the first step that isn't done.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { loginHref } from "@/features/auth/redirect";
import { Button, ErrorState, LoadingState, PageHeader } from "@/components/ui";
import { $api, apiErrorCode, type Schemas } from "@/lib/api/client";
import { homePathFor, useMe } from "@/lib/session";

import { Checklist } from "./checklist";
import { CompanyStep } from "./company-step";
import { FundingStep } from "./funding-step";
import { InviteStep } from "./invite-step";
import { ScheduleStep } from "./schedule-step";
import { doneCount, firstIncompleteStep, nextStep, resolveActiveStep, setupGuard, STEPS, type StepKey } from "./helpers";

export type SetupVariant = "public" | "staff";

export function SetupWizard({ variant }: { variant: SetupVariant }) {
  const router = useRouter();
  const me = useMe();
  // The generated error type is `never` (no documented error responses); real errors are API bodies.
  const meError: unknown = me.error;
  const signedOut = !!meError && apiErrorCode(meError) === "unauthorized";
  const guard = variant === "public" && me.data ? setupGuard(me.data, homePathFor(me.data)) : null;
  const redirectTo = signedOut ? loginHref("/setup") : guard?.kind === "redirect" ? guard.to : null;

  useEffect(() => {
    if (redirectTo) router.replace(redirectTo);
  }, [redirectTo, router]);

  let body: React.ReactNode;
  if (meError && !signedOut) body = <ErrorState error={meError} onRetry={() => void me.refetch()} />;
  else if (!me.data || redirectTo) body = <LoadingState label={redirectTo ? "Taking you to the right place" : "Loading"} />;
  else body = <Wizard hasCompany={!!me.data.company} companyName={me.data.company?.legal_name ?? null} />;

  if (variant === "staff") return <div className="flex flex-col gap-8">{body}</div>;
  return (
    <>
      <header className="border-b border-line bg-card">
        <div className="mx-auto flex min-h-16 max-w-[1184px] flex-wrap items-center justify-between gap-4 px-4 md:px-8">
          <span className="wordmark text-2xl">Forté</span>
          <span className="text-note">Sandbox. No real money moves.</span>
        </div>
      </header>
      <main className="mx-auto flex max-w-[1184px] flex-col gap-8 px-4 pt-10 pb-24 md:px-8 md:pt-12">{body}</main>
    </>
  );
}

function Wizard({ hasCompany, companyName }: { hasCompany: boolean; companyName: string | null }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [picked, setPicked] = useState<StepKey | null>(null);
  const [finishing, setFinishing] = useState(false);

  const companyQuery = $api.useQuery("get", "/api/company", {}, { enabled: hasCompany });
  const company: Schemas["CompanyOut"] | null = hasCompany ? (companyQuery.data ?? null) : null;
  const setup = company?.setup ?? null;
  const scheduleDone = setup?.pay_schedule === true;
  const periodsQuery = $api.useQuery("get", "/api/pay-periods", {}, { enabled: scheduleDone });
  const membersQuery = $api.useQuery("get", "/api/members", {}, { enabled: hasCompany });

  const keys = {
    me: $api.queryOptions("get", "/api/auth/me", {}).queryKey,
    dashboard: $api.queryOptions("get", "/api/dashboard", {}).queryKey,
    company: $api.queryOptions("get", "/api/company", {}).queryKey,
    periods: $api.queryOptions("get", "/api/pay-periods", {}).queryKey,
    members: $api.queryOptions("get", "/api/members", {}).queryKey,
  };

  if (hasCompany && companyQuery.isError) {
    return <ErrorState error={companyQuery.error} onRetry={() => void companyQuery.refetch()} />;
  }
  if (hasCompany && !company) return <LoadingState layout="form" label="Loading your setup" />;

  const active = resolveActiveStep(setup, picked);
  const allDone = doneCount(setup) === STEPS.length;
  const advance = (from: StepKey) => setPicked(nextStep(from) ?? from);

  /** Fresh session and dashboard data first, then Home (which reads both). */
  async function finish() {
    setFinishing(true);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.me }),
      queryClient.invalidateQueries({ queryKey: keys.dashboard }),
      queryClient.invalidateQueries({ queryKey: keys.company }),
    ]);
    router.push("/admin");
  }

  const name = company?.legal_name ?? companyName;
  const resume = firstIncompleteStep(setup);

  return (
    <>
      <PageHeader
        title={name ? `Set up ${name.replace(/\.$/, "")}` : "Set up your company"}
        lead={
          resume === null
            ? "Everything is set."
            : "Four short steps, and each one saves as you go. You're the Admin, so only you can approve payroll."
        }
      />
      <div className="grid items-start gap-10 md:grid-cols-[240px_minmax(0,1fr)] lg:gap-16">
        <div className="md:sticky md:top-24">
          <Checklist
            setup={setup}
            active={active}
            onSelect={setPicked}
            footer={
              // One "Finish setup", in the step itself (S2). The rail only offers to leave.
              company &&
              !allDone && (
                <div className="flex flex-col items-start gap-1 border-t border-line pt-4">
                  <Button variant="quiet" className="px-0" onClick={() => void finish()} disabled={finishing}>
                    Save and finish later
                  </Button>
                  <p className="m-0 text-note">You can change any of this later.</p>
                </div>
              )
            }
          />
        </div>

        <div className="min-w-0 max-w-[720px]">
          {active === "company" && (
            <CompanyStep
              key={company?.id ?? "new"}
              company={company}
              onSaved={(saved) => {
                queryClient.setQueryData(keys.company, saved);
                void queryClient.invalidateQueries({ queryKey: keys.me });
                void queryClient.invalidateQueries({ queryKey: keys.dashboard });
                advance("company");
              }}
            />
          )}
          {active === "funding" && (
            <FundingStep
              account={company?.funding_account ?? null}
              onContinue={() => advance("funding")}
              onSaved={async () => {
                await queryClient.invalidateQueries({ queryKey: keys.company });
                advance("funding");
              }}
            />
          )}
          {active === "schedule" && (
            <ScheduleStep
              company={company}
              periods={periodsQuery.data}
              onContinue={() => advance("schedule")}
              onSaved={async (periods) => {
                // Stay here: the first period's dates are shown under the form once saved.
                setPicked("schedule");
                queryClient.setQueryData(keys.periods, periods);
                await queryClient.invalidateQueries({ queryKey: keys.company });
              }}
            />
          )}
          {active === "invite" && (
            <InviteStep
              members={membersQuery.data}
              invited={setup?.team_invited === true}
              onInvited={() => {
                void queryClient.invalidateQueries({ queryKey: keys.company });
                void queryClient.invalidateQueries({ queryKey: keys.members });
              }}
              onFinish={() => void finish()}
            />
          )}
        </div>
      </div>
    </>
  );
}
