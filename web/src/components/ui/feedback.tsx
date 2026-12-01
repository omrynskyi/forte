"use client";
/**
 * Page furniture and feedback (W-01, restyled to the v2 canvas): PageHeader, Banner, EmptyState,
 * LoadingState, ErrorState, ConfirmDialog (native <dialog>), Table. Grayscale; only alert uses the
 * --alert token (D28).
 */
import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";

import Link from "next/link";

import { apiErrorMessage } from "@/lib/api/client";

import { Skeleton, SkeletonRows, type RowLayout } from "./loading";
import { cx } from "./cx";
import { Button } from "./index";

export type BackLink = { href: string; label: string };

/**
 * Title, one muted lead line, and the page's primary actions on the right. No eyebrow: the nav
 * already says where you are. Nested pages pass `back` ("← Payroll") instead.
 */
export function PageHeader({
  back,
  title,
  lead,
  actions,
  aside,
}: {
  back?: BackLink;
  title: string;
  lead?: ReactNode;
  actions?: ReactNode;
  /** Something shown before the title block, like an avatar. */
  aside?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-4">
      {back && <BackCrumb {...back} />}
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div className="flex min-w-0 flex-[1_1_480px] items-center gap-5">
          {aside}
          <div className="flex min-w-0 flex-col gap-2">
            <h1 className="text-title m-0">{title}</h1>
            {lead && <div className="text-lead m-0">{lead}</div>}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-3">{actions}</div>}
      </div>
    </header>
  );
}

export function BackCrumb({ href, label }: BackLink) {
  return (
    <Link href={href} className="inline-flex min-h-8 items-center gap-1.5 self-start text-sm font-medium text-ink-muted hover:text-ink">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M15 6l-6 6 6 6" />
      </svg>
      {label}
    </Link>
  );
}

export type BannerTone = "info" | "preview" | "warning" | "alert";

const BANNER_LABEL: Record<BannerTone, string> = {
  info: "Note",
  preview: "Preview",
  warning: "Heads up",
  alert: "Problem",
};

function BannerIcon({ tone }: { tone: BannerTone }) {
  const common = {
    width: 18,
    height: 18,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    className: "mt-0.5 shrink-0",
  };
  if (tone === "alert" || tone === "warning") {
    return (
      <svg {...common}>
        <path d="M12 3l9.5 17h-19z" />
        <path d="M12 10v4M12 17.5h.01" />
      </svg>
    );
  }
  if (tone === "preview") {
    return (
      <svg {...common}>
        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v5M12 16h.01" />
    </svg>
  );
}

/**
 * A callout: icon + a bold line + body. The icon and its screen-reader word keep meaning out of
 * color alone. `alert` uses role="alert" and the --alert edge; the others role="status".
 */
export function Banner({ tone = "info", title, children }: { tone?: BannerTone; title?: string; children?: ReactNode }) {
  return (
    <div
      role={tone === "alert" ? "alert" : "status"}
      className={cx(
        "flex items-start gap-3 rounded-md p-4",
        tone === "alert" ? "border border-alert bg-card text-alert" : "bg-paper-alt text-ink",
        tone === "preview" && "border border-dashed border-line-strong bg-card",
      )}
    >
      <BannerIcon tone={tone} />
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="sr-only">{BANNER_LABEL[tone]}: </span>
        {title && <p className="m-0 text-[15px] font-medium text-ink">{title}</p>}
        {children && <div className="text-sm text-ink-soft">{children}</div>}
      </div>
    </div>
  );
}

/** Heading rank for page furniture, so a screen's outline has no gaps (h1 -> h2, never h1 -> h3). */
export type HeadingLevel = 1 | 2 | 3;
export function Heading({ level, className, children }: { level: HeadingLevel; className?: string; children: ReactNode }) {
  const Tag = `h${level}` as const;
  return <Tag className={className}>{children}</Tag>;
}

export function EmptyState({
  title,
  children,
  action,
  level = 3,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  level?: HeadingLevel;
}) {
  return (
    <div className="flex flex-col items-start gap-2 rounded-md bg-paper-alt p-6">
      <Heading level={level} className="text-subtitle m-0">
        {title}
      </Heading>
      {children && <div className="text-[15px] text-ink-soft">{children}</div>}
      {action}
    </div>
  );
}

export function LoadingState({ label = "Loading", layout, className }: {
  label?: string;
  layout?: RowLayout | "card" | "detail";
  className?: string;
}) {
  if (layout) {
    return (
      <div role="status" className={cx("w-full", className)}>
        <span className="sr-only">{label}…</span>
        {(layout === "detail" || layout === "hours" || layout === "form") && <Skeleton className="mb-5 h-8 w-2/3 max-w-xs" />}
        {(layout === "card" || layout === "detail" || layout === "hours") && <Skeleton className="mb-4 h-32 w-full rounded-lg" />}
        {layout !== "card" && <SkeletonRows layout={layout === "detail" ? "list" : layout} count={layout === "hours" ? 7 : 4} />}
      </div>
    );
  }

  return (
    <div role="status" className="flex items-center gap-3 p-8 text-base text-ink-muted">
      <span aria-hidden className="size-3 animate-pulse rounded-full bg-mark" />
      {label}…
    </div>
  );
}

/** Pass the `error` from `$api.useQuery`; the message comes from `apiErrorMessage`. */
export function ErrorState({
  error,
  onRetry,
  title = "We couldn't load this",
  level = 3,
}: {
  error: unknown;
  onRetry?: () => void;
  title?: string;
  level?: HeadingLevel;
}) {
  return (
    <div role="alert" className="flex flex-col items-start gap-3 rounded-lg border border-alert bg-card p-6">
      <Heading level={level} className="text-subtitle m-0">
        {title}
      </Heading>
      <p className="m-0 text-base text-ink-soft">{apiErrorMessage(error)}</p>
      {onRetry && <Button onClick={onRetry}>Try again</Button>}
    </div>
  );
}

/** Native <dialog> opened with showModal(): focus trap, Escape and backdrop come from the browser. */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  busy,
  footnote,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  children?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  busy?: boolean;
  /** Shown beside the buttons, e.g. "This can't be undone." */
  footnote?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault(); // the parent owns `open`
        onCancel();
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(34rem,calc(100vw-2rem))] rounded-lg border border-line bg-card p-6 text-ink backdrop:bg-black/40"
    >
      <div className="flex flex-col gap-5">
        <h2 id={titleId} className="text-heading m-0">
          {title}
        </h2>
        {children && <div className="text-[15px] text-ink-soft">{children}</div>}
        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-line pt-5">
          {footnote && <p className="m-0 mr-auto flex-[1_1_12rem] text-sm font-medium text-ink">{footnote}</p>}
          <Button onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button variant="primary" onClick={onConfirm} loading={busy}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </dialog>
  );
}

export type TableColumn<Row> = {
  key: string;
  header: string;
  width?: string;
  placeholder?: ReactNode;
  /** Hide the header text visually (it stays for screen readers). */
  hideHeader?: boolean;
  /** Right-align with tabular numbers (money, hours). */
  numeric?: boolean;
  /** Secondary text color. */
  muted?: boolean;
  cell: (row: Row) => ReactNode;
};

/** Table classes shared with the hand-built tables (timesheets, team, audit) so they all match. */
export const TABLE = {
  /** Wrapper: the card edge. `relative` keeps sr-only text inside the scroll box (no sideways page scroll). */
  wrap: "relative overflow-x-auto rounded-lg border border-line bg-card",
  table: "w-full border-collapse text-[15px] leading-[1.45] text-ink",
  th: "whitespace-nowrap border-b border-line bg-paper-alt px-4 py-3 text-left text-[13px] font-medium text-ink-muted",
  td: "border-b border-line px-4 py-4 align-middle",
  /** The footer total row: one hairline above, gray ground. */
  foot: "border-t border-line-strong bg-paper-alt px-4 py-4 font-medium",
} as const;

/** One table style everywhere: inside a card, gray header row, hairlines, a gray total row. */
export function Table<Row>({
  caption,
  columns,
  rows,
  rowKey,
  total,
  minWidth = 640,
  loadingRows = 0,
  marked,
}: {
  caption: string;
  columns: Array<TableColumn<Row>>;
  rows: Row[];
  rowKey: (row: Row) => string;
  total?: Record<string, ReactNode>;
  /** Below this width the table scrolls inside its card. */
  minWidth?: number;
  loadingRows?: number;
  /** Rows that need attention get a thin ink edge on the left. */
  marked?: (row: Row) => boolean;
}) {
  return (
    <div className={TABLE.wrap}>
      <table aria-busy={loadingRows > 0 || undefined} className={cx(TABLE.table, columns.every((c) => c.width) && "table-fixed")} style={{ minWidth }}>
        <caption className="sr-only">{caption}</caption>
        <colgroup>
          {columns.map((c) => <col key={c.key} style={{ width: c.width }} />)}
        </colgroup>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} scope="col" className={cx(TABLE.th, c.numeric && "text-right")}>
                {c.hideHeader ? <span className="sr-only">{c.header}</span> : c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: loadingRows }, (_, i) => (
            <tr key={i} aria-hidden="true" className="[&:last-child>td]:border-b-0">
              {columns.map((c) => <td key={c.key} className={TABLE.td}>{c.placeholder}</td>)}
            </tr>
          ))}
          {rows.map((row) => {
            const mark = marked?.(row) ?? false;
            return (
              <tr key={rowKey(row)} className="[&:last-child>td]:border-b-0">
                {columns.map((c, i) => (
                  <td
                    key={c.key}
                    className={cx(
                      TABLE.td,
                      c.numeric && "num text-right",
                      c.muted ? "text-ink-soft" : "text-ink",
                      mark && "bg-paper-alt/60",
                      mark && i === 0 && "shadow-[inset_2px_0_0_var(--ink)]",
                    )}
                  >
                    {c.cell(row)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
        {total && (
          <tfoot>
            <tr>
              {columns.map((c) => (
                <td key={c.key} className={cx(TABLE.foot, c.numeric && "num text-right")}>
                  {total[c.key]}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
