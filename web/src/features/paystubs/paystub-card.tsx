"use client";

// D-05: one row of the paystubs list (docs/design/screens/Emp-Paystubs.dc.html `.stub`).
import Link from "next/link";

import { Money, StatusPill } from "@/components/ui";

import { formatShortDay } from "../home/dates";
import { stubBadges, stubSubtitle } from "./paystub-logic";
import type { Summary } from "./paystub-logic";

export function PaystubCard({ stub, first }: { stub: Summary; first?: boolean }) {
  const badges = stubBadges(stub);
  return (
    <li className={first ? "border-t-2 border-ink" : undefined}>
      <Link
        href={`/me/paystubs/${stub.id}`}
        className="flex min-h-16 items-center justify-between gap-4 border-b border-line py-3"
      >
        <span className="flex min-w-0 flex-col items-start gap-1.5">
          <strong>{formatShortDay(stub.pay_date)}</strong>
          {badges.length > 0 ? (
            <span className="flex flex-wrap gap-1.5">
              {badges.map((b) => (
                <StatusPill key={b.key} current={b.key === "preview"}>
                  {b.label}
                </StatusPill>
              ))}
            </span>
          ) : null}
          <span className="text-note">{stubSubtitle(stub)}</span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-0.5">
          <Money cents={stub.net_cents} className="font-bold" />
          <span className="text-note">take home</span>
        </span>
      </Link>
    </li>
  );
}
