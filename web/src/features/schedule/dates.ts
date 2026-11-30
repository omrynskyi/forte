/** Date-only schedule display (D23). UTC arithmetic avoids laptop timezone/DST drift.
 * Draft setup previews use Mon–Fri business days, matching the API; saved API dates win.
 */
export function scheduleDay(iso: string): string {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
}
export function periodForPayday(payDate: string) {
  const end = new Date(`${payDate}T12:00:00Z`);
  end.setUTCDate(end.getUTCDate() - 5);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - 13);
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}
export function previewSchedule(payDate: string, leadDays: number) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(payDate) || ![1, 2, 3].includes(leadDays)) return null;
  const date = new Date(`${payDate}T12:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== payDate || [0, 6].includes(date.getUTCDay())) return null;
  let left = leadDays;
  while (left > 0) {
    date.setUTCDate(date.getUTCDate() - 1);
    if (![0, 6].includes(date.getUTCDay())) left--;
  }
  return { ...periodForPayday(payDate), approvalDay: date.toISOString().slice(0, 10) };
}
export function pacificDeadline(iso: string) {
  const date = new Date(iso);
  return {
    day: new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(date),
    label: new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", year: "numeric" }).format(date),
    time: new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit" }).format(date) + " PT",
  };
}

/** Compact range; retain years only when the range crosses a year boundary. */
export function scheduleRange(start: string, end: string): string {
  if (start.slice(0, 4) !== end.slice(0, 4)) return `${scheduleDay(start)}, ${start.slice(0, 4)} – ${scheduleDay(end)}, ${end.slice(0, 4)}`;
  return `${scheduleDay(start)}–${start.slice(0, 7) === end.slice(0, 7) ? Number(end.slice(8)) : scheduleDay(end)}`;
}
