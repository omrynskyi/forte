import type { ReactNode } from "react";

export function Wordmark({ className = "" }: { className?: string }) {
  return <span className={`wordmark text-[26px] leading-9 ${className}`}>Forté</span>;
}

/** A fake paystub for the sign-in panel (NFR-9: fake data only). Integer cents. */
const SAMPLE = {
  period: "Oct 26 to Nov 8",
  gross: 240000,
  lines: [
    { label: "Federal income tax", note: "Based on your W-4", cents: 27720 },
    { label: "Social Security", note: "6.2% of what you earned", cents: 14880 },
    { label: "Medicare", note: "1.45% of what you earned", cents: 3480 },
    { label: "California income tax", note: "Based on your DE 4", cents: 12000 },
    { label: "California disability insurance", note: "Covers you if you can't work for a while", cents: 3120 },
  ],
};

const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);

function SamplePaystub() {
  const net = SAMPLE.gross - SAMPLE.lines.reduce((t, l) => t + l.cents, 0);
  return (
    <div className="flex flex-col gap-3.5 rounded-lg border border-line bg-card p-5 text-[15px]">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[13px] font-medium text-ink-muted">Paystub</span>
        <span className="text-note">{SAMPLE.period}</span>
      </div>
      <div className="num flex items-baseline justify-between gap-3 font-medium">
        <span>You earned</span>
        <span>{usd(SAMPLE.gross)}</span>
      </div>
      <ul className="m-0 flex list-none flex-col gap-3 border-t border-line p-0 pt-3.5">
        {SAMPLE.lines.map((l) => (
          <li key={l.label} className="flex items-start justify-between gap-3">
            <span className="flex flex-col">
              <span>{l.label}</span>
              <span className="text-note">{l.note}</span>
            </span>
            <span className="num text-ink-soft">-{usd(l.cents)}</span>
          </li>
        ))}
      </ul>
      <div className="num text-total flex items-baseline justify-between gap-3 border-t border-ink pt-3.5">
        <span>You take home</span>
        <span>{usd(net)}</span>
      </div>
    </div>
  );
}

/**
 * Sign-in layout (v2 canvas "Sign in"): the form on the left; on wide screens a light panel on the
 * right shows what Forté is for, a paystub that explains itself. On a phone it's one column.
 */
export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-paper md:flex-row">
      <main className="flex flex-1 flex-col gap-8 px-6 pt-8 pb-10 md:px-12 md:py-10">
        <Wordmark />
        <div className="flex w-full flex-1 items-center justify-center">
          <div className="flex w-full max-w-[400px] flex-col">{children}</div>
        </div>
      </main>
      <aside
        aria-label="What Forté does"
        className="hidden flex-1 items-center justify-center bg-paper-alt px-12 py-16 lg:flex"
      >
        <div className="flex w-full max-w-[420px] flex-col gap-6">
          <div className="flex flex-col gap-2">
            <h2 className="text-heading m-0">Every paycheck, explained.</h2>
            <p className="m-0 text-ink-soft">Your team sees what they earned, what was taken out and why, before payday.</p>
          </div>
          <SamplePaystub />
        </div>
      </aside>
    </div>
  );
}
