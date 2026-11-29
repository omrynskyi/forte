/** Date helpers for the employee home. API dates are "YYYY-MM-DD" with no time zone. */

/** "2026-11-13" -> a local Date at midnight (never `new Date("2026-11-13")`, which is UTC). */
export function parseIsoDate(iso: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "Tuesday, Nov 10" */
export function formatLongDay(d: Date): string {
  return d.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
}

/** "Friday, Nov 13" from an API date. Falls back to the raw string if it can't be parsed. */
export function formatPayDay(iso: string): string {
  const d = parseIsoDate(iso);
  return d ? formatLongDay(d) : iso;
}

/** "Oct 30" from an API date. */
export function formatShortDay(iso: string): string {
  const d = parseIsoDate(iso);
  return d ? d.toLocaleDateString("en-US", { month: "short", day: "numeric" }) : iso;
}
