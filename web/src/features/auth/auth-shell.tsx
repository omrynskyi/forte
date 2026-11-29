import type { ReactNode } from "react";

export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`font-display text-[32px] leading-9 font-medium tracking-[-0.02em] ${className}`}>Forté</span>
  );
}

/**
 * Sign-in layout (Main.dc.html): a dark brand panel beside the form on desktop; on a phone the
 * panel is hidden and the form is a single column under the wordmark (Emp-SignIn.dc.html).
 */
export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      <section
        aria-hidden
        className="hidden flex-1 flex-col justify-between gap-12 tile-gradient p-16 md:flex"
      >
        <span className="font-display text-[40px] leading-11 font-medium tracking-[-0.02em]">Forté</span>
        <div className="flex flex-col gap-6">
          <p className="m-0 font-display text-[56px] leading-[60px] font-medium tracking-[-0.02em] lg:text-[72px] lg:leading-[76px]">
            Payroll can&rsquo;t be wrong.
          </p>
          <p className="m-0 max-w-[440px] text-xl text-on-tile-soft">
            Every line explained, and ready to preview a few days before payday.
          </p>
        </div>
        <span className="text-base text-on-tile-soft">Smoothest payroll experience</span>
      </section>
      <main className="flex flex-1 flex-col px-6 pt-8 pb-10 md:items-center md:justify-center md:px-8 md:py-16">
        <Wordmark className="md:hidden" />
        <div className="flex w-full max-w-[400px] flex-1 flex-col justify-center py-10 md:flex-none md:py-0">
          {children}
        </div>
      </main>
    </div>
  );
}
