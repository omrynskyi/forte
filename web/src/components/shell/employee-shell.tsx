"use client";

/**
 * D-02. The phone-first frame for everything under /me (docs/design/screens/Emp-Home.dc.html).
 *
 * - Guard: useMe() -> loading, /login on 401, otherwise employeeRedirect() (see employee-guard.ts).
 *   Children render only once the visitor is allowed to be here, so pages never fetch for
 *   someone who is about to be redirected.
 * - Frame: max 480px column (centered on desktop), bottom tab bar with safe-area padding.
 * - No tab bar for former employees or inside the onboarding wizard; those get a slim header
 *   with Sign out instead. Staff who are also on payroll get a way back to the staff app.
 */
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import type { ReactNode } from "react";

import { Button, ErrorState, LINK, LoadingState, cx } from "@/components/ui";
import { $api, apiErrorCode } from "@/lib/api/client";
import { homePathFor, useMe } from "@/lib/session";
import type { Me } from "@/lib/session";

import { employeeRedirect, inOnboarding, isFormer, isStaffRole } from "./employee-guard";

type Tab = { href: string; label: string; icon: ReactNode; hourlyOnly?: boolean };

const ICON = {
  width: 22,
  height: 22,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

const TABS: Tab[] = [
  {
    href: "/me",
    label: "Home",
    icon: (
      <svg {...ICON}>
        <path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
      </svg>
    ),
  },
  {
    href: "/me/hours",
    label: "Hours",
    hourlyOnly: true,
    icon: (
      <svg {...ICON}>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </svg>
    ),
  },
  {
    href: "/me/paystubs",
    label: "Paystubs",
    icon: (
      <svg {...ICON}>
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <path d="M14 2v6h6" />
        <path d="M8 13h8" />
        <path d="M8 17h8" />
      </svg>
    ),
  },
  {
    href: "/me/account",
    label: "Account",
    icon: (
      <svg {...ICON}>
        <circle cx="12" cy="8" r="4" />
        <path d="M4 21a8 8 0 0 1 16 0" />
      </svg>
    ),
  },
];

function isActive(href: string, pathname: string): boolean {
  return href === "/me" ? pathname === "/me" : pathname === href || pathname.startsWith(`${href}/`);
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-paper text-ink">
      <div className="mx-auto flex min-h-dvh w-full max-w-[480px] flex-col bg-paper sm:border-x sm:border-line">
        {children}
      </div>
    </div>
  );
}

function TabBar({ pathname, isHourly }: { pathname: string; isHourly: boolean | undefined }) {
  const tabs = TABS.filter((t) => !t.hourlyOnly || isHourly);
  return (
    <nav
      aria-label="Main"
      className="sticky bottom-0 z-10 flex gap-1 border-t border-line bg-card px-3 pt-2 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
    >
      {isHourly === undefined && <div aria-hidden className="h-14 flex-1 animate-pulse rounded-sm bg-paper-alt" />}
      {isHourly !== undefined && tabs.map((tab) => {
        const active = isActive(tab.href, pathname);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? "page" : undefined}
            className={cx(
              "flex min-h-14 min-w-11 flex-1 flex-col items-center justify-center gap-1 text-[13px] font-medium leading-4",
              active ? "text-ink" : "text-ink-muted hover:text-ink",
            )}
          >
            <span className={cx("flex h-8 w-14 items-center justify-center rounded-sm", active && "bg-track")}>{tab.icon}</span>
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** Slim header for screens without a tab bar (onboarding, former employees, staff visiting). */
function TopBar({ me, pathname }: { me: Me; pathname: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const logout = $api.useMutation("post", "/api/auth/logout", {
    onSettled: () => {
      queryClient.clear();
      router.replace("/login");
    },
  });
  const staff = isStaffRole(me.membership?.role);
  // Staff on payroll get the way back everywhere in /me, not only on tab-less screens.
  const showBack = staff;
  const showSignOut = isFormer(me) || inOnboarding(pathname);
  if (!showBack && !showSignOut) return null;

  return (
    <header className="flex min-h-12 items-center justify-between gap-3 px-5 pt-4 text-sm">
      {showBack ? (
        <Link href={homePathFor(me)} className={cx(LINK, "inline-flex min-h-11 items-center")}>
          Back to staff view
        </Link>
      ) : (
        <span className="wordmark text-xl">Forté</span>
      )}
      {showSignOut && (
        <Button variant="quiet" loading={logout.isPending} onClick={() => logout.mutate({})}>
          Sign out
        </Button>
      )}
    </header>
  );
}

export function EmployeeShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const meQuery = useMe();
  const me = meQuery.data;

  const unauthorized = meQuery.isError && apiErrorCode(meQuery.error) === "unauthorized";
  const redirectTo = me ? employeeRedirect(me, pathname, homePathFor(me)) : null;
  const showTabs = !!me && !redirectTo && !isFormer(me) && !inOnboarding(pathname);

  // The Hours tab is for hourly employees only; /api/me/home says which one this is. React Query
  // shares the request with the home page. Former employees can't call it, so skip it for them.
  const home = $api.useQuery("get", "/api/me/home", {}, { enabled: showTabs, staleTime: 30_000 });

  useEffect(() => {
    if (unauthorized) router.replace("/login");
    else if (redirectTo) router.replace(redirectTo);
  }, [unauthorized, redirectTo, router]);

  if (meQuery.isError && !unauthorized) {
    return (
      <Frame>
        <div className="p-6">
          <ErrorState error={meQuery.error} onRetry={() => meQuery.refetch()} level={1} />
        </div>
      </Frame>
    );
  }

  if (!me || unauthorized || redirectTo) {
    return (
      <Frame>
        <LoadingState label="Loading your pay" />
      </Frame>
    );
  }

  return (
    <Frame>
      <TopBar me={me} pathname={pathname} />
      <main className="flex min-w-0 flex-1 flex-col">{children}</main>
      {showTabs && <TabBar pathname={pathname} isHourly={home.isPending ? undefined : home.data?.is_hourly === true} />}
    </Frame>
  );
}
