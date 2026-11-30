"use client";

// D-05: one row of the paystubs list (v2 canvas "Pay list" `.list-row`).
import Link from "next/link";

import { Chevron, Money, Tag } from "@/components/ui";

import { formatShortDay } from "../home/dates";
import { stubBadges, stubSubtitle } from "./paystub-logic";
import type { Summary } from "./paystub-logic";

export function PaystubCard({ stub }: { stub: Summary }) {
  const badges = stubBadges(stub);
  return (
    <li className="border-b border-line last:border-b-0">
      <Link href={`/me/paystubs/${stub.id}`} className="flex min-h-[60px] items-center justify-between gap-3 px-4 py-3 hover:bg-paper-alt focus-visible:bg-paper-alt focus-visible:underline">
        <span className="flex min-w-0 flex-col items-start gap-1">
          <span className="font-medium">{formatShortDay(stub.pay_date)}</span>
          <span className="text-note">{stubSubtitle(stub)}</span>
          {badges.length > 0 && (
            <span className="flex flex-wrap gap-1.5">
              {badges.map((b) => (
                <Tag key={b.key} tone={b.key === "preview" ? "quiet" : "outline"}>
                  {b.label}
                </Tag>
              ))}
            </span>
          )}
        </span>
        <span className="flex shrink-0 items-center gap-2">
          <span className="flex flex-col items-end">
            <Money cents={stub.net_cents} className="font-medium" />
            <span className="text-note">take home</span>
          </span>
          <Chevron />
        </span>
      </Link>
    </li>
  );
}
