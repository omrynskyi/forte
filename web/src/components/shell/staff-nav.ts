/**
 * Pure logic for the staff shell (C-01): which links each role sees, which link is active, and
 * whether a signed-in user belongs in the staff app. No React here so it is unit-tested directly.
 */
import type { Me } from "@/lib/session";

export type StaffRole = "admin" | "payroll_manager";

export type NavItem = { label: string; href: string };

/**
 * One vocabulary and one order for both roles (G12), filtered by role. Each role's home comes first:
 * the Admin's is /admin, the Payroll Manager's is /payroll.
 */
export const ADMIN_NAV: readonly NavItem[] = [
  { label: "Home", href: "/admin" },
  { label: "Payroll", href: "/payroll" },
  { label: "Timesheets", href: "/timesheets" },
  { label: "Employees", href: "/employees" },
  { label: "Corrections", href: "/corrections" },
  { label: "Team", href: "/admin/team" },
  { label: "History", href: "/admin/history" },
  { label: "Company setup", href: "/admin/setup" },
];

export const MANAGER_NAV: readonly NavItem[] = [
  { label: "Payroll", href: "/payroll" },
  { label: "Timesheets", href: "/timesheets" },
  { label: "Employees", href: "/employees" },
  { label: "Corrections", href: "/corrections" },
  { label: "History", href: "/admin/history" },
];

export const ROLE_LABEL: Record<StaffRole, string> = {
  admin: "Admin",
  payroll_manager: "Payroll Manager",
};

export function navFor(role: StaffRole): readonly NavItem[] {
  return role === "admin" ? ADMIN_NAV : MANAGER_NAV;
}

function isPrefix(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * The one nav item that matches `pathname`: the longest matching href wins, so `/admin/team`
 * lights "Team" and not "Home" (`/admin`), while `/payroll/runs/x` lights Payroll.
 */
export function activeHref(items: readonly NavItem[], pathname: string): string | null {
  let best: string | null = null;
  for (const { href } of items) {
    const path = href.split("?")[0]; // a link may carry a query string
    if (isPrefix(pathname, path) && (best === null || path.length > best.split("?")[0].length)) best = href;
  }
  return best;
}

/** Pages under /admin that a Payroll Manager may open (C-11: they see only their own audit entries). */
const MANAGER_ADMIN_PATHS: readonly string[] = ["/admin/history"];

export function isAdminOnlyPath(pathname: string): boolean {
  return isPrefix(pathname, "/admin") && !MANAGER_ADMIN_PATHS.some((p) => isPrefix(pathname, p));
}

export type StaffGuard = { kind: "ok"; role: StaffRole } | { kind: "redirect"; to: string };

/**
 * Does this signed-in user belong in the staff app, on this path?
 * - no company, former, or employee role -> `home` (the caller passes homePathFor(me); kept as an
 *   argument so this file has no runtime imports and runs under `node --test`)
 * - Payroll Manager on /admin/* -> /payroll (Admin-only area), except /admin/history
 */
export function staffGuard(me: Me, pathname: string, home: string): StaffGuard {
  const m = me.membership;
  const isStaff = m?.role === "admin" || m?.role === "payroll_manager";
  if (!me.company || !m || m.status === "former" || !isStaff) {
    return { kind: "redirect", to: home };
  }
  if (m.role === "payroll_manager" && isAdminOnlyPath(pathname)) {
    return { kind: "redirect", to: "/payroll" };
  }
  return { kind: "ok", role: m.role as StaffRole };
}
