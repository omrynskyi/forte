"use client";

/**
 * D-03: /me/account (Emp-Deposit). The masked profile (SSN and bank account show last 4 only) with
 * three edits: bank details, tax withholding, and name / address / SSN. Changing personal info asks
 * for the SSN again because the API replaces the whole record (PersonalInfoIn). A bank failure
 * reason shows under the field it is about. No change hold or personal email (cut, see D3 and
 * docs/DESIGN_NOTES.md).
 */
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { Banner, Button, ErrorState, LoadingState } from "@/components/ui";
import { $api } from "@/lib/api/client";

import { BankForm, PersonalInfoForm, WithholdingForm } from "./forms";
import type { Profile } from "./forms";
import { depositLabel, formatAddress, maskedSsn, withholdingSummary } from "./helpers";

type Editing = "bank" | "withholding" | "personal" | null;

function Row({ label, children, first }: { label: string; children: ReactNode; first?: boolean }) {
  return (
    <div
      className={
        "flex min-h-11 items-start justify-between gap-4 border-b border-line py-3" + (first ? " border-t-2 border-t-ink" : "")
      }
    >
      <span className="shrink-0 text-sm text-ink-muted">{label}</span>
      <span className="min-w-0 text-right break-words">{children}</span>
    </div>
  );
}

function SectionTitle({ children }: { children: string }) {
  return <h2 className="font-display m-0 border-b-2 border-ink pb-3 text-xl leading-6 font-medium">{children}</h2>;
}

/** Opening an editor unmounts the button that opened it, so move the keyboard to the editor's heading. */
function EditorCard({ title, children }: { title: string; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <section aria-label={title} className="flex flex-col gap-4 rounded-md bg-paper-alt p-6">
      <h3 ref={heading} tabIndex={-1} className="text-heading m-0">
        {title}
      </h3>
      {children}
    </section>
  );
}

function AccountBody({ profile }: { profile: Profile }) {
  const [editing, setEditing] = useState<Editing>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const done = (message: string) => () => {
    setEditing(null);
    setNotice(message);
  };
  const open = (which: Exclude<Editing, null>) => {
    setNotice(null);
    setEditing(which);
  };
  const close = () => setEditing(null);

  // When an editor closes (Save or Cancel), its heading disappears; return to the button that opened it.
  const opener = useRef<Exclude<Editing, null> | null>(null);
  useEffect(() => {
    if (editing) opener.current = editing;
    else if (opener.current) {
      document.getElementById(`edit-${opener.current}`)?.focus();
      opener.current = null;
    }
  }, [editing]);

  return (
    <div className="flex flex-col gap-8 px-6 pt-8 pb-8">
      <header className="flex flex-col gap-2">
        <p className="eyebrow">Account</p>
        <h1 className="text-title m-0">Direct deposit</h1>
      </header>

      {notice && (
        <Banner tone="info" title={notice} />
      )}

      <section className="flex flex-col gap-4">
        <div className="flex flex-col">
          <Row label="Paid to now" first>
            <strong>{depositLabel(profile.deposit_account)}</strong>
          </Row>
        </div>
        {editing === "bank" ? (
          <EditorCard title="Change bank details">
            <BankForm
              variant="inline"
              submitLabel="Save"
              secondaryLabel="Cancel"
              onSecondary={close}
              onSaved={done("Bank details saved.")}
            />
          </EditorCard>
        ) : (
          <div className="flex">
            <Button id="edit-bank" variant="quiet" className="-ml-6" onClick={() => open("bank")}>
              {profile.deposit_account ? "Change bank details" : "Add bank details"}
            </Button>
          </div>
        )}
      </section>

      <section className="flex flex-col gap-4">
        <div className="flex flex-col">
          <SectionTitle>Your details</SectionTitle>
          <Row label="Name">{`${profile.first_name} ${profile.last_name}`}</Row>
          <Row label="Work email">{profile.email}</Row>
          <Row label="Social Security number">
            <span className="num">{maskedSsn(profile.ssn_last4)}</span>
          </Row>
          <Row label="Home address">{profile.address ? formatAddress(profile.address) : "Not set"}</Row>
        </div>
        {editing === "personal" ? (
          <EditorCard title="Change name, address or SSN">
            <p className="text-note m-0">
              We ask for your SSN again whenever these change, so nobody can edit them from an open phone.
            </p>
            <PersonalInfoForm
              variant="inline"
              profile={profile}
              submitLabel="Save"
              secondaryLabel="Cancel"
              onSecondary={close}
              onSaved={done("Your details are saved.")}
            />
          </EditorCard>
        ) : (
          <div className="flex">
            <Button id="edit-personal" variant="quiet" className="-ml-6" onClick={() => open("personal")}>
              Change name, address or SSN
            </Button>
          </div>
        )}
      </section>

      <section className="flex flex-col gap-4">
        <div className="flex flex-col">
          <SectionTitle>Tax withholding</SectionTitle>
          <Row label="W-4 and DE 4">{withholdingSummary(profile.withholding)}</Row>
        </div>
        {editing === "withholding" ? (
          <EditorCard title="Change tax withholding">
            <WithholdingForm
              variant="inline"
              profile={profile}
              submitLabel="Save"
              secondaryLabel="Cancel"
              onSecondary={close}
              onSaved={done("Tax withholding saved.")}
            />
          </EditorCard>
        ) : (
          <div className="flex">
            <Button id="edit-withholding" variant="quiet" className="-ml-6" onClick={() => open("withholding")}>
              Change tax withholding
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}

export function AccountPage() {
  const profile = $api.useQuery("get", "/api/me/profile", {});
  if (profile.isError) {
    return (
      <div className="p-6">
        <ErrorState error={profile.error} onRetry={() => profile.refetch()} level={1} />
      </div>
    );
  }
  if (!profile.data) return <LoadingState label="Loading your account" />;
  // Keyed by employee so the editors never carry state between people.
  return <AccountBody key={profile.data.employee_id} profile={profile.data} />;
}
