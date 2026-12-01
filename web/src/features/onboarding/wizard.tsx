"use client";

/**
 * D-03: the 3-step phone onboarding (Emp-Onboard-1..3). One component, three routes:
 *   /me/onboarding/address  step 1  about you
 *   /me/onboarding/taxes    step 2  W-4 / DE 4
 *   /me/onboarding/deposit  step 3  direct deposit, then finish -> /me
 *
 * Resume: the employee shell sends unfinished employees to step 1, and step 1 forwards them to the
 * first incomplete step (from `/api/auth/me` -> onboarding). Back from step 2 comes to step 1 with
 * `?edit=1` so that forward hop doesn't undo it. A step can't be opened before the ones ahead of
 * it are done. The shell hides the tab bar here and shows a slim header with Sign out.
 */
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef } from "react";

import { ErrorState, LoadingState } from "@/components/ui";
import { $api } from "@/lib/api/client";
import { useMe } from "@/lib/session";

import { BankForm, PersonalInfoForm, WithholdingForm } from "./forms";
import type { Profile } from "./forms";
import { STEP_PATHS, firstIncompleteStep, stepRedirect } from "./helpers";
import type { Step } from "./helpers";

const COPY: Record<Step, { title: (p: Profile) => string; lead: (p: Profile) => string }> = {
  1: {
    title: (p) => `Hi ${p.first_name}. Let's get you set up.`,
    lead: (p) => `Three short steps. ${p.company_name} can't pay you until they're done.`,
  },
  2: {
    title: () => "How much tax to take out.",
    lead: () =>
      "These answers match the federal W-4 and California's DE 4. We use them to work out your income tax. You can change them any time.",
  },
  3: {
    title: () => "Where should we send your pay?",
    lead: () => "We encrypt your bank details. Only people who need them can see them.",
  },
};

function Progress({ step }: { step: Step }) {
  return (
    <div className="flex flex-col gap-3">
      <p className="sr-only">Step {step} of 3</p>
      <div className="flex gap-2" aria-hidden="true">
        {([1, 2, 3] as const).map((n) => (
          <span key={n} className={n <= step ? "h-1.5 flex-1 rounded-[3px] bg-ink" : "h-1.5 flex-1 rounded-[3px] bg-track"} />
        ))}
      </div>
    </div>
  );
}

function StepScreen({ step }: { step: Step }) {
  const router = useRouter();
  const params = useSearchParams();
  const me = useMe();
  const profile = $api.useQuery("get", "/api/me/profile", {});

  const onboarding = me.data?.onboarding;
  const editing = params.get("edit") === "1";
  const first = firstIncompleteStep(onboarding);

  // Where this visit should really be (null = right here).
  let redirectTo: string | null = null;
  if (me.data) {
    const ahead = stepRedirect(step, onboarding);
    if (ahead) redirectTo = STEP_PATHS[ahead];
    else if (step === 1 && !editing) {
      // Entry point: pick up at the first unfinished step, or leave when everything is done.
      redirectTo = first === null ? "/me" : first === 1 ? null : STEP_PATHS[first];
    }
  }

  useEffect(() => {
    if (redirectTo) router.replace(redirectTo);
  }, [redirectTo, router]);

  // Each step is a new "page" to a keyboard or screen-reader user: start them at its heading.
  const headingRef = useRef<HTMLHeadingElement>(null);
  const ready = !!me.data && !!profile.data && !redirectTo;
  useEffect(() => {
    if (ready) headingRef.current?.focus({ preventScroll: true });
  }, [ready, step]);

  if (me.isError) return <ErrorState error={me.error} onRetry={() => me.refetch()} level={1} />;
  if (profile.isError) return <ErrorState error={profile.error} onRetry={() => profile.refetch()} level={1} />;
  if (!me.data || !profile.data || redirectTo) return <LoadingState layout="form" className="px-5 pt-6" label="Loading your setup" />;

  const p = profile.data;
  const common = { variant: "wizard" as const };
  const goBack = (to: Step) => () => router.push(to === 1 ? `${STEP_PATHS[1]}?edit=1` : STEP_PATHS[to]);

  return (
    <div className="flex flex-1 flex-col">
      <div className="flex flex-col gap-6 px-5 pt-6 pb-6">
        <Progress step={step} />
        <div className="flex flex-col gap-2">
          <h1 ref={headingRef} tabIndex={-1} className="text-title m-0 text-[28px] outline-none">
            {COPY[step].title(p)}
          </h1>
          <p className="text-lead m-0">{COPY[step].lead(p)}</p>
        </div>
      </div>
      {step === 1 && (
        <PersonalInfoForm {...common} profile={p} submitLabel="Continue" onSaved={() => router.push(STEP_PATHS[2])} />
      )}
      {step === 2 && (
        <WithholdingForm
          {...common}
          profile={p}
          submitLabel="Continue"
          secondaryLabel="Back"
          onSecondary={goBack(1)}
          onSaved={() => router.push(STEP_PATHS[3])}
        />
      )}
      {step === 3 && (
        <BankForm
          {...common}
          submitLabel="Finish setup"
          secondaryLabel="Back"
          onSecondary={goBack(2)}
          onSaved={() => router.replace("/me")}
        />
      )}
    </div>
  );
}

export function OnboardingStep({ step }: { step: Step }) {
  // useSearchParams() needs a Suspense boundary (web/AGENTS.md).
  return (
    <Suspense fallback={<LoadingState layout="form" className="px-5 pt-6" label="Loading your setup" />}>
      <StepScreen step={step} />
    </Suspense>
  );
}

/** /me/onboarding itself: send the visitor to the first incomplete step. */
export function OnboardingIndex() {
  const router = useRouter();
  const me = useMe();
  const first = me.data ? firstIncompleteStep(me.data.onboarding) : undefined;
  useEffect(() => {
    if (first === undefined) return;
    router.replace(first === null ? "/me" : STEP_PATHS[first]);
  }, [first, router]);
  if (me.isError) return <ErrorState error={me.error} onRetry={() => me.refetch()} level={1} />;
  return <LoadingState layout="form" className="px-5 pt-6" label="Loading your setup" />;
}
