"use client";
/**
 * Frame around every Admin / Payroll Manager page (C-01, v2 canvas "Top bar"): wordmark, one row of
 * nav, and an account menu (name, role, Sign out) on the right. On a phone the nav becomes its own
 * scrolling row under the wordmark, so the page title is near the top (G14). One content column for
 * every staff page (G13). Also the auth guard for the (staff) route group: see staffGuard().
 */
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import type { ReactNode } from "react";

import { $api, apiErrorCode } from "@/lib/api/client";
import { homePathFor, useMe, type Me } from "@/lib/session";

import { Avatar, cx, ErrorState, LoadingState } from "@/components/ui";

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

  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    function revealActive() {
      const link = nav?.querySelector<HTMLElement>('[aria-current="page"]');
      if (!nav || !link || nav.scrollWidth <= nav.clientWidth) return;
      const bounds = nav.getBoundingClientRect();
      const item = link.getBoundingClientRect();
      if (item.right > bounds.right - 24) nav.scrollLeft += item.right - bounds.right + 24;
      else if (item.left < bounds.left + 12) nav.scrollLeft += item.left - bounds.left - 12;
    }
    const observer = new ResizeObserver(revealActive);
    observer.observe(nav);
    revealActive();
    return () => observer.disconnect();
  }, [active]);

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

  const name = me.display_name ?? me.email;

  return (
    <div className="min-h-dvh bg-paper text-ink">
      <header className="sticky top-0 z-20 border-b border-line bg-card">
        <div className="mx-auto flex max-w-[1264px] flex-wrap items-center gap-x-10 px-4 lg:flex-nowrap lg:px-8">
          <Link href={items[0].href} className="wordmark flex min-h-14 items-center text-2xl lg:min-h-16">
            Forté
          </Link>

          {/* Phones: the nav is its own row and scrolls sideways; the fade says there is more. */}
          <nav ref={navRef}
            aria-label="Main"
            className="order-last -mx-4 w-[calc(100%+2rem)] min-w-0 overflow-x-auto lg:order-none lg:mx-0 lg:w-auto lg:flex-1"
          >
            <ul className="m-0 flex list-none gap-6 p-0 px-4 pr-12 lg:gap-7 lg:px-0 lg:pr-0">
              {items.map((item) => {
                const on = item.href === active;
                return (
                  <li key={item.href} className="flex">
                    <Link
                      href={item.href}
                      aria-current={on ? "page" : undefined}
                      className={cx(
                        "inline-flex min-h-12 items-center whitespace-nowrap text-[15px] font-medium lg:min-h-16",
                        on ? "text-ink shadow-[inset_0_-2px_0_var(--ink)]" : "text-ink-muted hover:text-ink",
                      )}
                    >
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>

          {/* Re-keyed per page so the menu closes after navigating. */}
          <details key={pathname} className="group relative ml-auto">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-sm [&::-webkit-details-marker]:hidden">
              <span className="hidden flex-col items-end leading-tight lg:flex">
                <span className="text-sm font-medium">{name}</span>
                <span className="text-note">
                  {ROLE_LABEL[role]}, {me.company?.legal_name}
                </span>
              </span>
              <Avatar name={name} />
              <span className="sr-only">Account menu</span>
            </summary>
            <div className="absolute right-0 z-30 mt-2 flex w-64 flex-col gap-3 rounded-md border border-line bg-card p-4">
              <div className="flex flex-col">
                <span className="text-sm font-medium break-words">{name}</span>
                <span className="text-note">
                  {ROLE_LABEL[role]}, {me.company?.legal_name}
                </span>
              </div>
              <button
                type="button"
                onClick={signOut}
                disabled={logout.isPending}
                className="self-start text-sm font-medium text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink disabled:text-ink-muted"
              >
                {logout.isPending ? "Signing out…" : "Sign out"}
              </button>
              <p className="text-note m-0 border-t border-line pt-3">Sandbox. No real money moves.</p>
            </div>
          </details>
        </div>
      </header>

      <main className="mx-auto min-w-0 max-w-[1264px] px-4 pt-8 pb-24 lg:px-8 lg:pt-10">{children}</main>
    </div>
  );
}
