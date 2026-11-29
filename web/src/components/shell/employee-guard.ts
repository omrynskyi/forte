/**
 * Where an employee-app visitor belongs (D-02). Pure, so it is unit-tested (employee-guard.test.ts).
 * The shell calls it with the signed-in user, the current path and `homePathFor(me)` (the user's
 * own home: /setup, /admin, /payroll, /me/former ...). Returns the path to redirect to, or null
 * when the visitor may see this page.
 */

type MeLike = {
  employee_id: string | null;
  membership: { role: string; status: string } | null;
  company: unknown;
  onboarding: { complete: boolean } | null;
};

export const ONBOARDING_START = "/me/onboarding/address";
export const FORMER_HOME = "/me/former";

export function isStaffRole(role: string | undefined): boolean {
  return role === "admin" || role === "payroll_manager";
}

export function isFormer(me: MeLike): boolean {
  return me.membership?.status === "former";
}

export function inOnboarding(pathname: string): boolean {
  return pathname === "/me/onboarding" || pathname.startsWith("/me/onboarding/");
}

/** Former employees only see their documents: /me/former and paystubs (read-only). */
export function formerMayVisit(pathname: string): boolean {
  return (
    pathname === FORMER_HOME ||
    pathname === "/me/paystubs" ||
    pathname.startsWith("/me/paystubs/")
  );
}

export function employeeRedirect(me: MeLike, pathname: string, ownHome: string): string | null {
  // Not set up, or a staff member who isn't on payroll: this area isn't theirs.
  if (!me.membership || !me.company || !me.employee_id) return ownHome;

  if (isFormer(me)) return formerMayVisit(pathname) ? null : FORMER_HOME;

  // Staff who are also on payroll may look at /me/* whenever they like; only employees are
  // pushed through onboarding.
  const staff = isStaffRole(me.membership.role);
  if (!staff && me.onboarding && !me.onboarding.complete && !inOnboarding(pathname)) {
    return ONBOARDING_START;
  }
  // An active employee has no business on the former-employee page.
  if (pathname === FORMER_HOME) return "/me";
  return null;
}
