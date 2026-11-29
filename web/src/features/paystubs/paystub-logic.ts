/**
 * D-05. Pure helpers for the paystubs list and detail (no React, so they are unit-tested).
 * Types come from the generated API schema; money stays integer cents, hours integer minutes.
 */
import type { Schemas } from "@/lib/api/client";
import { formatCents, formatHours } from "../../lib/money.ts";

import { formatPayDay, formatShortDay } from "../home/dates.ts";

export type Summary = Schemas["PaystubSummary"];
export type Detail = Schemas["PaystubDetail"];
export type Line = Schemas["PaystubLine"];
export type CorrectionBrief = Schemas["CorrectionBrief"];

/** Previews first, then final stubs; newest pay date first inside each group. Stable. */
export function sortStubs<T extends Pick<Summary, "is_preview" | "pay_date">>(stubs: readonly T[]): T[] {
  return stubs
    .map((stub, index) => ({ stub, index }))
    .sort((a, b) => {
      if (a.stub.is_preview !== b.stub.is_preview) return a.stub.is_preview ? -1 : 1;
      if (a.stub.pay_date !== b.stub.pay_date) return a.stub.pay_date < b.stub.pay_date ? 1 : -1; // ISO dates sort as text
      return a.index - b.index;
    })
    .map(({ stub }) => stub);
}

const RUN_TYPE_LABEL: Record<Summary["run_type"], string> = {
  regular: "Regular pay",
  bonus: "Bonus",
  correction: "Correction",
  final: "Final paycheck",
};

export function runTypeLabel(runType: Summary["run_type"]): string {
  return RUN_TYPE_LABEL[runType] ?? "Pay";
}

const CORRECTION_STATUS_LABEL: Record<CorrectionBrief["status"], string> = {
  opened: "Started",
  in_review: "Waiting for approval",
  approved: "Approved, on its way",
  paid: "Paid",
  cancelled: "Cancelled",
};

export function correctionStatusLabel(status: CorrectionBrief["status"]): string {
  return CORRECTION_STATUS_LABEL[status] ?? status;
}

/** "missed_hours" -> "Missed hours". Unknown reasons are shown as plain words, never raw codes. */
export function correctionReasonLabel(reason: string): string {
  const words = reason.replace(/[_-]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Correction";
}

export type StubBadge = { key: "preview" | "correction" | "has-correction"; label: string };

/** Pills for a list row. Preview first, then correction state. */
export function stubBadges(stub: Pick<Summary, "is_preview" | "run_type" | "corrects_item_id" | "corrections">): StubBadge[] {
  const badges: StubBadge[] = [];
  if (stub.is_preview) badges.push({ key: "preview", label: "Preview" });
  if (stub.run_type === "correction" || stub.corrects_item_id) {
    badges.push({ key: "correction", label: "Correction" });
  }
  const open = stub.corrections.filter((c) => c.status !== "cancelled");
  if (open.length > 0) {
    const allPaid = open.every((c) => c.status === "paid");
    badges.push({
      key: "has-correction",
      label: allPaid ? "Corrected" : "Correction in progress",
    });
  }
  return badges;
}

/** Second line of a list row when there is no pill to say what it is: "Paid" or the run type. */
export function stubSubtitle(stub: Pick<Summary, "is_preview" | "run_type">): string {
  if (stub.is_preview) return runTypeLabel(stub.run_type);
  return stub.run_type === "regular" ? "Paid" : `Paid · ${runTypeLabel(stub.run_type)}`;
}

/** "Oct 26 to Nov 8" (or "Oct 26 to Nov 8, 2026" when withYear), or null with no period. */
export function formatPeriod(start: string | null, end: string | null, withYear = false): string | null {
  if (!start || !end) return null;
  const year = withYear ? `, ${end.slice(0, 4)}` : "";
  return `${formatShortDay(start)} to ${formatShortDay(end)}${year}`;
}

/** "Sent to the account ending 3347 on Friday, Nov 13." Previews say "will be sent". */
export function depositSentence(detail: Pick<Detail, "deposit_account_last4" | "pay_date" | "is_preview">): string {
  const day = formatPayDay(detail.pay_date);
  const verb = detail.is_preview ? "Will be sent" : "Sent";
  if (!detail.deposit_account_last4) return `No bank account on file. Your pay date is ${day}.`;
  return `${verb} to the account ending ${detail.deposit_account_last4} on ${day}.`;
}

/** "80.0 hours at $24.50 an hour" for hourly stubs; null for salary or when there are no minutes. */
export function hoursSummary(detail: Pick<Detail, "pay_type" | "minutes" | "rate_cents">): string | null {
  if (detail.pay_type !== "hourly" || detail.minutes == null) return null;
  return `${formatHours(detail.minutes)} hours at ${formatCents(detail.rate_cents)} an hour`;
}

export type StandardRow = { key: string; label: string; cents: number; kind: "earning" | "tax" };

/** Rows of the standard paystub table: earnings, then each tax. Sums are derived, never re-computed. */
export function standardRows(detail: Pick<Detail, "earnings" | "taxes">): StandardRow[] {
  return [
    ...detail.earnings.map((l) => ({ key: l.code, label: l.label, cents: l.amount_cents, kind: "earning" as const })),
    ...detail.taxes.map((l) => ({ key: l.code, label: l.label, cents: l.amount_cents, kind: "tax" as const })),
  ];
}

/** Link target for a correction row: its own paystub once it exists. */
export function correctionHref(c: Pick<CorrectionBrief, "correction_item_id">): string | null {
  return c.correction_item_id ? `/me/paystubs/${c.correction_item_id}` : null;
}
