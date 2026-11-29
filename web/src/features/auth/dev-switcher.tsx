"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Banner, Button, EmptyState, ErrorState, LoadingState } from "@/components/ui";
import { $api, apiErrorCode, apiErrorMessage } from "@/lib/api/client";
import { homePathFor } from "@/lib/session";

import { groupDevUsers } from "./dev-groups";
import { startSession } from "./session-cache";

/** /dev: one-click sign-in for rehearsals (D10). The API answers 404 when this is switched off. */
export function DevSwitcher() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const users = $api.useQuery("get", "/api/auth/dev/users", {}, { retry: false });
  const login = $api.useMutation("post", "/api/auth/dev/login");
  const [pending, setPending] = useState<string | null>(null);

  function signInAs(email: string) {
    setPending(email);
    login.mutate(
      { body: { email } },
      {
        onSuccess: (me) => {
          startSession(queryClient, me);
          router.push(homePathFor(me));
        },
        onSettled: () => setPending(null),
      },
    );
  }

  let body;
  if (users.isPending) {
    body = <LoadingState label="Loading people" />;
  } else if (users.isError && apiErrorCode(users.error) === "not_found") {
    body = (
      <EmptyState title="The dev switcher is turned off here.">
        It only runs in development and demo setups. Use the email sign-in instead.
      </EmptyState>
    );
  } else if (users.isError) {
    body = <ErrorState error={users.error} onRetry={() => users.refetch()} />;
  } else if (users.data.length === 0) {
    body = (
      <EmptyState title="No people yet.">
        Load demo data with <code>make seed scene=demo</code>.
      </EmptyState>
    );
  } else {
    body = (
      <div className="flex flex-col gap-8">
        {login.isError && (
          <Banner tone="alert" title="Couldn't sign in">
            {apiErrorMessage(login.error)}
          </Banner>
        )}
        {groupDevUsers(users.data).map((group) => (
          <section key={group.key} aria-labelledby={`dev-${group.key}`} className="flex flex-col gap-3">
            <h2 id={`dev-${group.key}`} className="text-heading m-0">
              {group.title}
            </h2>
            <ul className="m-0 flex list-none flex-col gap-3 p-0">
              {group.users.map((u) => (
                <li
                  key={u.email}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line-soft bg-card p-4"
                >
                  <div className="flex min-w-0 flex-col">
                    <span className="text-base font-semibold text-ink">{u.display_name}</span>
                    <span className="text-note break-all">{u.email}</span>
                  </div>
                  <Button size="sm" onClick={() => signInAs(u.email)} disabled={login.isPending}>
                    {pending === u.email ? "Signing in…" : "Sign in"}
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-8 px-6 py-10">
      <header className="flex flex-col gap-2">
        <p className="eyebrow">Development only</p>
        <h1 className="text-title m-0">Dev sign-in switcher</h1>
        <p className="text-lead m-0">Pick a person and you&rsquo;re signed in as them. No email needed.</p>
      </header>
      {body}
    </div>
  );
}
