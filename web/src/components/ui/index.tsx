/**
 * Forte UI primitives, v2 (the "Forté app pages" canvas). One button pair with an 8 px radius, one
 * card, one hairline, small rectangular tags for status (never pills), sentence-case labels.
 * Import from "@/components/ui" everywhere; don't restyle these per page.
 */
import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode } from "react";

import { formatCents } from "@/lib/money";

import { Spinner } from "./loading";
import { cx } from "./cx";
import { Heading } from "./feedback";
import type { HeadingLevel } from "./feedback";

export { cx } from "./cx";
export * from "./loading";
export * from "./fields";
export * from "./feedback";
export * from "./run-tracker";

type Variant = "primary" | "secondary" | "quiet";
type Size = "md" | "sm";

/** Shared by <Button> and <LinkButton> so a link that acts like a button looks exactly like one. */
export function buttonClass({ variant = "secondary", size = "md", block = false }: { variant?: Variant; size?: Size; block?: boolean }) {
  return cx(
    "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-sm border font-medium transition-[background-color,border-color,transform] duration-150",
    "active:translate-y-px disabled:translate-y-0 disabled:cursor-not-allowed disabled:border-track disabled:bg-track disabled:text-ink-muted",
    size === "md" ? "h-11 text-[15px]" : "h-9 text-sm",
    variant === "quiet" ? "px-2" : size === "md" ? "px-5" : "px-3.5",
    block && "w-full",
    variant === "primary" && "border-ink bg-ink text-on-ink hover:border-hover-ink hover:bg-hover-ink",
    variant === "secondary" && "border-line-strong bg-card text-ink hover:bg-paper-alt",
    variant === "quiet" &&
      "border-transparent bg-transparent text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink disabled:border-transparent disabled:bg-transparent",
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; block?: boolean; loading?: boolean };

export function Button({ variant = "secondary", size = "md", block, className, type = "button", loading, disabled, children, ...rest }: ButtonProps) {
  return (
    <button type={type} disabled={disabled || loading} aria-busy={loading || undefined} className={cx("relative", buttonClass({ variant, size, block }), className)} {...rest}>
      {loading ? (
        <>
          <span className="inline-flex items-center gap-2 opacity-0">{children}</span>
          <span className="absolute inset-0 flex items-center justify-center"><Spinner /></span>
        </>
      ) : children}
    </button>
  );
}

/** A link that looks like <Button> (a <button> can't navigate). */
export function LinkButton({
  href,
  variant = "secondary",
  size = "md",
  block,
  className,
  children,
}: {
  href: string;
  variant?: Variant;
  size?: Size;
  block?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link href={href} className={cx(buttonClass({ variant, size, block }), className)}>
      {children}
    </Link>
  );
}

/** Underlined text link: the quiet way to go somewhere. */
export const LINK =
  "font-medium text-ink underline decoration-line-strong underline-offset-4 transition-[text-decoration-color] hover:decoration-ink";

export type TagTone = "solid" | "outline" | "quiet";

/**
 * A status, drawn as a small rectangle with a dot so it never reads as a button.
 * `solid` = needs someone's action (Waiting for you, Needs setup); `outline` = a settled fact
 * (Paid, Ready); `quiet` = background info (Preview, Cancelled, Invited).
 */
export function Tag({ tone = "outline", children, className }: { tone?: TagTone; children: ReactNode; className?: string }) {
  return (
    <span
      className={cx(
        "inline-flex h-[26px] items-center gap-1.5 self-start whitespace-nowrap rounded-[6px] border px-2.5 text-[13px] font-medium leading-none",
        tone === "solid" && "border-ink bg-ink text-on-ink",
        tone === "outline" && "border-line-strong bg-card text-ink",
        tone === "quiet" && "border-line bg-card text-ink-muted",
        className,
      )}
    >
      <span
        aria-hidden
        className={cx(
          "size-1.5 shrink-0 rounded-full border-[1.5px]",
          tone === "solid" ? "border-on-ink bg-on-ink" : tone === "outline" ? "border-ink" : "border-mark",
        )}
      />
      {children}
    </span>
  );
}

/**
 * One card: white with a hairline (`raised`, the thing to act on), or the gray `muted` panel for
 * groups and side notes. `flush` drops the padding for a table or list that fills the card.
 */
export function Card({
  tone = "raised",
  title,
  children,
  className,
  level = 2,
  flush = false,
  as: Tag = "section",
}: {
  tone?: "muted" | "raised";
  title?: string;
  children?: ReactNode;
  className?: string;
  level?: HeadingLevel;
  flush?: boolean;
  as?: "section" | "div" | "aside";
}) {
  return (
    <Tag
      aria-label={Tag === "div" ? undefined : title}
      className={cx(
        "flex min-w-0 flex-col",
        tone === "muted" ? "rounded-md bg-paper-alt" : "rounded-lg border border-line bg-card",
        flush ? "overflow-hidden" : cx("gap-4", tone === "muted" ? "p-5" : "p-6"),
        className,
      )}
    >
      {title && (
        <Heading level={level} className="text-subtitle m-0">
          {title}
        </Heading>
      )}
      {children}
    </Tag>
  );
}

/** Label / value rows (`.rows` in the design). The last row has no rule. */
export function Rows({ children, className }: { children: ReactNode; className?: string }) {
  return <dl className={cx("m-0 flex flex-col", className)}>{children}</dl>;
}

export function Row({ label, children, total = false }: { label: ReactNode; children: ReactNode; total?: boolean }) {
  return (
    <div
      className={cx(
        "flex items-baseline justify-between gap-4 last:border-b-0",
        total ? "mt-1 border-t border-ink pt-4" : "border-b border-line py-3 text-[15px]",
      )}
    >
      <dt className={total ? "text-total text-ink" : "text-ink-soft"}>{label}</dt>
      <dd className={cx("num m-0 text-right font-medium text-ink", total && "text-total")}>{children}</dd>
    </div>
  );
}

/** Initials in a gray circle. Decorative: the name is always next to it. */
export function Avatar({ name, size = "md" }: { name: string; size?: "md" | "lg" }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
  return (
    <span
      aria-hidden
      className={cx(
        "inline-flex shrink-0 items-center justify-center rounded-full bg-track font-medium text-ink",
        size === "lg" ? "size-16 text-xl" : "size-9 text-[13px]",
      )}
    >
      {initials || "?"}
    </span>
  );
}

/** Avatar + name (+ a muted second line). */
export function Person({ name, detail, strong = true }: { name: string; detail?: ReactNode; strong?: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-3">
      <Avatar name={name} />
      <span className="flex min-w-0 flex-col">
        <span className={strong ? "font-medium text-ink" : "text-ink"}>{name}</span>
        {detail && <span className="text-note">{detail}</span>}
      </span>
    </span>
  );
}

/** Integer cents -> "$1,960.00" with tabular figures. */
export function Money({ cents, className }: { cents: number; className?: string }) {
  return <span className={cx("num", className)}>{formatCents(cents)}</span>;
}

export function Chevron({ className }: { className?: string }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={cx("shrink-0 text-ink-muted", className)}>
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

/** Skeleton-only: marks a screen whose task hasn't landed yet. Delete it when you build the page. */
export function TaskPlaceholder({ task, title, design }: { task: string; title: string; design?: string }) {
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4 p-8">
      <h1 className="text-title m-0">{title}</h1>
      <p className="text-lead m-0">This screen is not built yet (task {task}).</p>
      {design && (
        <p className="text-note m-0">
          Design: <code>docs/design/screens/{design}.dc.html</code>
        </p>
      )}
    </div>
  );
}

/** Segmented filter (`.seg` in the design): one choice from a few, each with an optional count. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string; count?: number }>;
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex max-w-full gap-0.5 overflow-x-auto rounded-[10px] bg-track p-[3px]">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(o.value)}
            className={cx(
              "inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-sm px-3.5 text-sm font-medium",
              on ? "bg-card text-ink shadow-[0_1px_2px_rgba(30,30,30,.08),0_0_0_1px_var(--line)]" : "text-ink-soft hover:text-ink",
            )}
          >
            {o.label}
            {o.count !== undefined && <span className="num text-xs text-ink-muted">{o.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
