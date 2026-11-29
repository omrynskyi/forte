/** Groups the dev switcher's users for display (D-01). Pure, so it is unit tested. */

export type DevUser = {
  email: string;
  display_name: string;
  role: "admin" | "payroll_manager" | "employee";
  status: "invited" | "active" | "former" | "removed";
};

export type DevGroup = { key: string; title: string; users: DevUser[] };

const ORDER: Array<{ key: string; title: string; match: (u: DevUser) => boolean }> = [
  { key: "admin", title: "Admin", match: (u) => u.role === "admin" && u.status === "active" },
  {
    key: "payroll_manager",
    title: "Payroll Manager",
    match: (u) => u.role === "payroll_manager" && u.status === "active",
  },
  { key: "employee", title: "Employee", match: (u) => u.role === "employee" && u.status === "active" },
  { key: "invited", title: "Invited", match: (u) => u.status === "invited" },
  { key: "former", title: "Former employee", match: (u) => u.status === "former" },
];

/** Non-empty groups in a fixed order; each user lands in exactly one (removed users are dropped). */
export function groupDevUsers(users: DevUser[]): DevGroup[] {
  const byName = (a: DevUser, b: DevUser) => a.display_name.localeCompare(b.display_name);
  return ORDER.map(({ key, title, match }) => ({
    key,
    title,
    users: users.filter(match).sort(byName),
  })).filter((g) => g.users.length > 0);
}
