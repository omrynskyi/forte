import { cx } from "./cx";

export function Skeleton({ className }: { className: string }) {
  return <span aria-hidden className={cx("block rounded-sm bg-track motion-safe:animate-pulse", className)} />;
}

export function Spinner() {
  return <span aria-hidden className="size-4 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin" />;
}

export type RowLayout = "list" | "table" | "form" | "hours";

export function SkeletonRows({ layout, count = 4 }: { layout: RowLayout; count?: number }) {
  return (
    <div aria-hidden>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className={layout === "form" ? "mb-5 flex flex-col gap-2" : "flex min-h-16 items-center justify-between gap-4 border-b border-line py-2"}>
          <Skeleton className={i % 2 ? "h-4 w-1/4" : "h-4 w-1/3"} />
          {layout === "table" && <Skeleton className="h-4 w-1/6" />}
          <Skeleton className={layout === "form" ? "h-12 w-full" : layout === "hours" ? "h-12 w-28" : "h-4 w-16"} />
        </div>
      ))}
    </div>
  );
}
