/**
 * Pure helpers for the corrections screens (C-10; design: Mgr-Correction). No React and no `@/`
 * value imports so `npm test` (node --test) can load this file directly.
 *
 * Reason is always "missed hours" and always off-cycle (D11). Money is integer cents; hours are
 * integer minutes.
 */
import type { components } from "../../lib/api/schema";
import { formatCents, formatHours, parseHoursToMinutes } from "../../lib/money.ts";
import { runErrorMessage } from "../runs/run-format.ts";

type S = components["schemas"];
export type CorrectionPreview = S["CorrectionPreview"];
export type CorrectionOut = S["CorrectionOut"];
export type CorrectionIn = S["CorrectionIn"];

/** How long to wait after the last keystroke before asking the API for a preview. */
export const PREVIEW_DEBOUNCE_MS = 400;

/** Same cap as the API (`missed_minutes` <= 14 days). */
export const MAX_MISSED_MINUTES = 14 * 1440;

// ---------------------------------------------------------------------------------------------
// Which paystubs can be corrected

/** The bits of a run item the "Fix a mistake" link needs. */
type ItemLike = { pay_type: string; is_caller: boolean };

/**
 * Only hourly pay can have missed hours (API: 409 `original_not_hourly`), and nobody corrects
 * their own pay (403 `own_compensation`), so those rows get no link.
 */
export function canCorrectItem(item: ItemLike): boolean {
  return item.pay_type === "hourly" && !item.is_caller;
}

export function correctionNewHref(itemId: string): string {
  return `/corrections/new?item=${encodeURIComponent(itemId)}`;
}

// ---------------------------------------------------------------------------------------------
// Hours owed input

export type HoursCheck =
  | { kind: "empty" }
  | { kind: "invalid"; message: string }
  | { kind: "ok"; minutes: number };

/** "6.5" or "6:30" -> minutes. Empty is not an error yet; it just means no preview. */
export function checkMissedHours(input: string): HoursCheck {
  if (input.trim() === "") return { kind: "empty" };
  const minutes = parseHoursToMinutes(input);
  if (minutes === null) return { kind: "invalid", message: "Enter hours like 6.5 or 6:30." };
  if (minutes <= 0) return { kind: "invalid", message: "Hours owed must be more than zero." };
  if (minutes > MAX_MISSED_MINUTES) return { kind: "invalid", message: "That's more than 14 days of hours." };
  return { kind: "ok", minutes };
}

/** The request body for both preview and create. The reason is fixed (D11). */
export function correctionBody(originalItemId: string, missedMinutes: number): CorrectionIn {
  return { original_item_id: originalItemId, reason: "missed_hours", missed_minutes: missedMinutes };
}

// ---------------------------------------------------------------------------------------------
// Preview

export type PreviewLines = { gross: number; withheld: number; takeHome: number };

/** The three lines under the form: earned, withheld, takes home. All integer cents. */
export function previewLines(p: Pick<CorrectionPreview, "gross_cents" | "employee_taxes_cents" | "net_cents">): PreviewLines {
  return { gross: p.gross_cents, withheld: p.employee_taxes_cents, takeHome: p.net_cents };
}

/** "$22.00 an hour" */
export function formatRate(rateCents: number): string {
  return `${formatCents(rateCents)} an hour`;
}

/** "68.0 hours, short by 6.5" (or just "68.0 hours" before any hours are entered). */
export function paidForSentence(originalMinutes: number | null, missedMinutes: number | null): string {
  if (originalMinutes === null) return "Hours not recorded";
  const base = `${formatHours(originalMinutes)} hours`;
  return missedMinutes ? `${base}, short by ${formatHours(missedMinutes)}` : base;
}

/** First name for sentences like "Tomas takes home". */
export function firstName(fullName: string): string {
  return fullName.trim().split(/\s+/)[0] || fullName;
}

// ---------------------------------------------------------------------------------------------
// List rows

/** "6.5 hours at $22.00 an hour" for a correction. */
export function correctionBasis(c: Pick<CorrectionOut, "missed_minutes" | "rate_cents">): string {
  return `${formatHours(c.missed_minutes)} hours at ${formatRate(c.rate_cents)}`;
}

/** Corrections that still need someone to act (not yet paid or cancelled). */
export function isOpenCorrection(c: Pick<CorrectionOut, "status">): boolean {
  return c.status === "opened" || c.status === "in_review";
}

/** Link text for the correction run: only a just-opened (draft) correction still needs submitting. */
export function correctionRunLinkLabel(c: Pick<CorrectionOut, "status">): string {
  return c.status === "opened" ? "Open and submit" : "Open run";
}

// ---------------------------------------------------------------------------------------------
// Errors in plain language

const MESSAGES: Record<string, string> = {
  original_not_paid: "Only a paycheck that has been paid can be corrected. Wait until its run is paid.",
  original_not_hourly: "Missed hours can only be added to an hourly paycheck. Salaried pay is fixed another way.",
  own_compensation: "Someone else must correct your pay. Ask another Payroll Manager or Admin.",
  employee_not_ready:
    "This employee needs tax withholding and a verified bank account before they can be paid. Finish that on their record, then try again.",
  tax_unavailable: "We couldn't reach the tax calculator, so nothing was created. Try again in a minute.",
  not_found: "We couldn't find that paycheck. It may belong to a different company, or the link is out of date.",
};

/** Turn anything an `$api` call throws into one plain sentence. Never returns a raw code. */
export function correctionErrorMessage(error: unknown): string {
  const detail = (error as { detail?: unknown } | null | undefined)?.detail;
  const code =
    typeof detail === "object" && detail !== null && !Array.isArray(detail)
      ? (detail as { code?: unknown }).code
      : undefined;
  if (typeof code === "string" && MESSAGES[code]) return MESSAGES[code];
  return runErrorMessage(error);
}
