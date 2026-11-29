/**
 * D-07. Pure helpers for the former-employee home (no React, so they are unit-tested).
 * Former employees keep read-only access to every paystub (TERM-2, D21).
 */
import { formatShortDay, parseIsoDate } from "../home/dates.ts";
import { runTypeLabel } from "../paystubs/paystub-logic.ts";
import type { Summary } from "../paystubs/paystub-logic.ts";

/** "2026-09-25" -> "Sep 25, 2026". null when missing or unparseable (callers fall back). */
export function formatEndedDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = parseIsoDate(iso);
  // parseIsoDate rolls impossible dates over ("2026-13-45" -> Feb 2027); treat those as missing.
  const [y, m, day] = iso.split("-").map(Number);
  if (!d || d.getFullYear() !== y || d.getMonth() + 1 !== m || d.getDate() !== day) return null;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/** "Your time at Larkspur Bakery ended Sep 25, 2026." Without a date: "... has ended."; without a company: "your employer". */
export function endedSentence(company: string | null | undefined, endDate: string | null | undefined): string {
  const name = company?.trim() || "your employer";
  const date = formatEndedDate(endDate);
  return date ? `Your time at ${name} ended ${date}.` : `Your time at ${name} has ended.`;
}

/** Newest pay date first; on the same day the final paycheck comes first. Stable, never mutates. */
export function orderFormerStubs<T extends Pick<Summary, "pay_date" | "run_type">>(stubs: readonly T[]): T[] {
  return stubs
    .map((stub, index) => ({ stub, index }))
    .sort((a, b) => {
      if (a.stub.pay_date !== b.stub.pay_date) return a.stub.pay_date < b.stub.pay_date ? 1 : -1; // ISO dates sort as text
      const aFinal = a.stub.run_type === "final";
      const bFinal = b.stub.run_type === "final";
      if (aFinal !== bFinal) return aFinal ? -1 : 1;
      return a.index - b.index;
    })
    .map(({ stub }) => stub);
}

export function isFinalPaycheck(stub: Pick<Summary, "run_type">): boolean {
  return stub.run_type === "final";
}

/** Pills for a row: "Final paycheck" (the filled one), then Preview / Correction states. */
export function formerBadges(
  stub: Pick<Summary, "is_preview" | "run_type" | "corrects_item_id">,
): { key: "final" | "preview" | "correction"; label: string }[] {
  const badges: { key: "final" | "preview" | "correction"; label: string }[] = [];
  if (isFinalPaycheck(stub)) badges.push({ key: "final", label: "Final paycheck" });
  if (stub.is_preview) badges.push({ key: "preview", label: "Preview" });
  if (stub.run_type === "correction" || stub.corrects_item_id) badges.push({ key: "correction", label: "Correction" });
  return badges;
}

/** Line under the date when there is no pill: "Paid", or "Paid · Bonus" for other run types. */
export function formerSubtitle(stub: Pick<Summary, "is_preview" | "run_type">): string {
  if (stub.is_preview) return runTypeLabel(stub.run_type);
  return stub.run_type === "regular" ? "Paid" : `Paid · ${runTypeLabel(stub.run_type)}`;
}

/** True when the stubs span more than one calendar year, so "Sep 25" alone would be ambiguous. */
export function spansYears(stubs: readonly Pick<Summary, "pay_date">[]): boolean {
  return new Set(stubs.map((s) => s.pay_date.slice(0, 4))).size > 1;
}

/** "Sep 25" or, when stubs span years, "Sep 25, 2026". */
export function stubDayLabel(iso: string, withYear: boolean): string {
  return withYear ? (formatEndedDate(iso) ?? iso) : formatShortDay(iso);
}

/** "contact Larkspur Bakery, Inc." + "." -> no doubled period. */
export function contactSentence(company: string | null | undefined): string {
  const name = company?.trim() || "your employer";
  return `To change something, contact ${name}${name.endsWith(".") ? "" : "."}`;
}
