"use client";

// D-07: Emp-Former (docs/design/screens/Emp-Former.dc.html). Read-only home for people who left:
// every paystub, with the final paycheck labeled, plus open and download. The shell (D-02) already
// hides the tab bar and sends former employees here from any other /me page.
import Link from "next/link";

import { EmptyState, ErrorState, LinkButton, LoadingState, Money, Tag } from "@/components/ui";
import { $api } from "@/lib/api/client";
import type { Schemas } from "@/lib/api/client";
import { useMe } from "@/lib/session";

import { PaystubPdfButton } from "../paystubs/pdf-button";
import { contactSentence, endedSentence, formerBadges, formerSubtitle, orderFormerStubs, spansYears, stubDayLabel } from "./former-logic";

function StubRow({ stub, withYear }: { stub: Schemas["PaystubSummary"]; withYear: boolean }) {
  const day = stubDayLabel(stub.pay_date, withYear);
  const badges = formerBadges(stub);
  return (
    <li aria-label={`Paystub for ${day}`} className="flex flex-col gap-3 border-b border-line px-4 py-3 last:border-b-0">
      <Link href={`/me/paystubs/${stub.id}`} className="flex min-h-14 items-center justify-between gap-4">
        <span className="flex min-w-0 flex-col items-start gap-1">
          <span className="font-medium">{day}</span>
          {badges.length > 0 ? (
            <span className="flex flex-wrap gap-1.5">
              {badges.map((b) => (
                <Tag key={b.key} tone={b.key === "final" ? "outline" : "quiet"}>
                  {b.label}
                </Tag>
              ))}
            </span>
          ) : (
            <span className="text-note">{formerSubtitle(stub)}</span>
          )}
        </span>
        <span className="flex shrink-0 flex-col items-end gap-0.5">
          <Money cents={stub.net_cents} className="font-medium" />
          <span className="text-note">take home</span>
        </span>
      </Link>
      <div role="group" aria-label={`Actions for the ${day} paystub`} className="flex flex-wrap items-start gap-3">
        <LinkButton href={`/me/paystubs/${stub.id}`} size="sm">
          <span aria-label={`Open paystub for ${day}`}>Open</span>
        </LinkButton>
        <PaystubPdfButton paystub={stub} />
      </div>
    </li>
  );
}

export function FormerHome() {
  const me = useMe();
  const profile = $api.useQuery("get", "/api/me/profile", {}, { staleTime: 30_000 });
  const stubs = $api.useQuery("get", "/api/me/paystubs", {}, { staleTime: 30_000 });

  const company = profile.data?.company_name ?? me.data?.company?.legal_name;
  const ordered = stubs.data ? orderFormerStubs(stubs.data) : [];
  const withYear = spansYears(ordered);

  return (
    <div className="flex flex-col gap-7 px-5 pt-6 pb-7">
      <div className="flex flex-col gap-2">
        <h1 className="text-title m-0 text-[28px]">Your documents</h1>
        <p className="text-lead m-0">
          {endedSentence(company, profile.data?.end_date)} You can still read and download everything here.
        </p>
      </div>

      <section aria-labelledby="former-stubs" className="flex flex-col gap-2">
        <h2 id="former-stubs" className="text-label m-0">
          Paystubs
        </h2>
        {stubs.isPending ? (
          <LoadingState layout="list" label="Loading your paystubs" />
        ) : stubs.isError ? (
          <ErrorState error={stubs.error} onRetry={() => stubs.refetch()} title="We couldn't load your paystubs" />
        ) : ordered.length === 0 ? (
          <EmptyState title="No paystubs">There are no paystubs on your record.</EmptyState>
        ) : (
          <ul aria-label="Paystubs" className="m-0 flex list-none flex-col overflow-hidden rounded-lg border border-line bg-card p-0">
            {ordered.map((stub) => (
              <StubRow key={stub.id} stub={stub} withYear={withYear} />
            ))}
          </ul>
        )}
      </section>

      <div className="flex flex-col gap-2 border-t border-line pt-4">
        <p className="text-note m-0">W-2 tax forms aren&apos;t available in this demo.</p>
        <p className="text-note m-0">Your details are read-only now. {contactSentence(company)}</p>
        {me.data?.email ? <p className="text-note m-0">You sign in with your personal email, {me.data.email}.</p> : null}
      </div>
    </div>
  );
}
