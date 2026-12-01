"use client";

import * as Popover from "@radix-ui/react-popover";
import { useRef, useState } from "react";
import { DayPicker } from "react-day-picker";
import "react-day-picker/style.css";

type CalendarProps = {
  label: string;
  value: string;
  min?: number | string;
  max?: number | string;
  disabled?: boolean;
  onChange: (value: string) => void;
};

function localDay(value?: string | number) {
  if (!value) return undefined;
  // An ISO date without a time parses as UTC. The calendar works in the user's timezone.
  const date = new Date(value + "T12:00:00");
  return Number.isNaN(date.getTime()) ? undefined : date;
}

export function DateCalendar({ label, value, min, max, disabled, onChange }: CalendarProps) {
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <Popover.Root
      open={Boolean(container) && !disabled}
      onOpenChange={(open) => setContainer(open ? trigger.current?.closest("dialog") ?? document.body : null)}
    >
      <Popover.Trigger asChild>
        <button
          type="button"
          ref={trigger}
          disabled={disabled}
          aria-label="Open calendar"
          title={`Choose ${label.toLowerCase()}`}
          className="absolute inset-y-1 right-1 grid w-10 place-items-center rounded-sm text-ink-soft hover:bg-paper-alt disabled:opacity-50"
        >
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
            <rect x="3" y="5" width="18" height="16" rx="2" />
            <path d="M7 3v4m10-4v4M3 10h18" strokeLinecap="round" />
          </svg>
        </button>
      </Popover.Trigger>
      {container && (
        // A native modal makes everything outside it inert, including a portal under body.
        <Popover.Portal container={container}>
          <Popover.Content
            aria-label={label}
            align="end"
            sideOffset={6}
            collisionPadding={8}
            onOpenAutoFocus={(event) => event.preventDefault()}
            className="z-50 max-h-[var(--radix-popover-content-available-height)] overflow-y-auto rounded-lg border border-line-strong bg-card p-3 text-sm text-ink shadow-lg"
          >
            <CalendarDays
              value={value}
              min={min}
              max={max}
              onChange={(day) => {
                onChange(day);
                setContainer(null);
              }}
            />
          </Popover.Content>
        </Popover.Portal>
      )}
    </Popover.Root>
  );
}

function CalendarDays({ value, min, max, onChange }: Pick<CalendarProps, "value" | "min" | "max" | "onChange">) {
  const selected = localDay(value);
  const earliest = localDay(min);
  const latest = localDay(max);
  const year = new Date().getFullYear();
  const startYear = Math.min(year - 120, selected?.getFullYear() ?? year, latest?.getFullYear() ?? year);
  const endYear = Math.max(year + 10, selected?.getFullYear() ?? year, earliest?.getFullYear() ?? year);

  return (
    <DayPicker
      mode="single"
      required
      autoFocus
      selected={selected}
      defaultMonth={selected}
      startMonth={earliest ?? new Date(startYear, 0)}
      endMonth={latest ?? new Date(endYear, 11)}
      disabled={[...(earliest ? [{ before: earliest }] : []), ...(latest ? [{ after: latest }] : [])]}
      captionLayout="dropdown"
      navLayout="around"
      className="[--rdp-accent-color:var(--ink)]! [--rdp-day-height:2.25rem]! [--rdp-day-width:2.25rem]! [--rdp-day_button-height:2.125rem]! [--rdp-day_button-width:2.125rem]! [&_.rdp-day_button:enabled:hover]:bg-paper-alt [&_.rdp-selected_.rdp-day_button]:bg-ink [&_.rdp-selected_.rdp-day_button]:text-card [&_.rdp-selected_.rdp-day_button:hover]:bg-ink"
      onSelect={(day) => {
        const month = String(day.getMonth() + 1).padStart(2, "0");
        const date = String(day.getDate()).padStart(2, "0");
        onChange(`${String(day.getFullYear()).padStart(4, "0")}-${month}-${date}`);
      }}
    />
  );
}
