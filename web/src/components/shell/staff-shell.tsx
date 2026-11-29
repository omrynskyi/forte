"use client";
/**
 * Desktop frame around every Admin / Payroll Manager page (C-01). Left rail >= 768 px, top bar
 * below. Also the auth guard for the (staff) route group: see staffGuard().
 */
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import type { ReactNode } from "react";

import { $api, apiErrorCode } from "@/lib/api/client";
import { homePathFor, useMe, type Me } from "@/lib/session";

import { Button, cx, ErrorState, LoadingState } from "@/components/ui";

import { activeHref, navFor, ROLE_LABEL, staffGuard, type StaffRole } from "./staff-nav";

export function StaffShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const query = useMe();
  const { data: me, isPending } = query;
  // The generated error type is `never` (no documented error responses); real errors are API bodies.
  const error: unknown = query.error;

  const unauthenticated = !!error && apiErrorCode(error) === "unauthorized";
  const guard = me ? staffGuard(me, pathname, homePathFor(me)) : null;
  const redirectTo = unauthenticated ? "/login" : guard?.kind === "redirect" ? guard.to : null;

  useEffect(() => {
    if (redirectTo) router.replace(redirectTo);
  }, [redirectTo, router]);

  if (error && !unauthenticated) {
    return (
      <div className="mx-auto max-w-xl p-8">
        <ErrorState error={error} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  if (isPending || !me || !guard || guard.kind === "redirect" || unauthenticated) {
    return <LoadingState label={redirectTo ? "Taking you to the right place" : "Loading"} />;
  }

  return (
    <Frame me={me} role={guard.role}>
      {children}
    </Frame>
  );
}

function Frame({ me, role, children }: { me: Me; role: StaffRole; children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const logout = $api.useMutation("post", "/api/auth/logout");

  const items = navFor(role);
  const active = activeHref(items, pathname);

  function signOut() {
    logout.mutate(
      {},
      {
        // Leave either way: if the call failed the cookie may still be set, but /login is the
        // one place that can recover, and the cache must not outlive the session.
        onSettled: () => {
          queryClient.clear();
          router.replace("/login");
        },
      },
    );
  }

  return (
    <div className="min-h-dvh bg-paper text-ink md:flex">
      <aside
        className={cx(
          "flex flex-col gap-3 border-b border-line bg-paper-alt px-4 py-3",
          "md:sticky md:top-0 md:h-dvh md:w-62 md:shrink-0 md:gap-8 md:self-start md:overflow-y-auto md:border-b-0 md:border-r md:px-6 md:py-8",
        )}
      >
        <div className="flex items-baseline justify-between gap-3 md:flex-col md:items-start md:gap-1">
          <span className="font-display text-[28px] font-medium leading-9 tracking-[-0.02em] md:text-[32px]">Forté</span>
          <span className="truncate text-[13px] leading-[18px] text-ink-muted">{me.company?.legal_name}</span>
        </div>

        <nav aria-label="Main" className="-mx-1 flex gap-1 overflow-x-auto px-1 md:mx-0 md:flex-col md:overflow-visible md:px-0">
          {items.map((item) => {
            const on = item.href === active;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={on ? "page" : undefined}
                className={cx(
                  "flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-sm px-4 text-base hover:bg-track",
                  on ? "bg-track font-bold text-ink" : "text-ink-soft",
                )}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-[13px] leading-[18px] text-ink-muted md:mt-auto md:flex-col md:items-start md:justify-start md:gap-1">
          <div className="flex flex-col">
            <span className="text-sm font-bold text-ink">{me.display_name ?? me.email}</span>
            <span>{ROLE_LABEL[role]}</span>
          </div>
          <Button size="sm" onClick={signOut} disabled={logout.isPending} className="md:mt-2">
            Sign out
          </Button>
          <span className="w-full md:w-auto">Sandbox. No real money moves.</span>
        </div>
      </aside>

      <main className="min-w-0 flex-1 px-4 py-8 md:px-16 md:py-12">{children}</main>
    </div>
  );
}
