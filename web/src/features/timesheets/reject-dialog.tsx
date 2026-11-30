"use client";
/**
 * Reject dialog (C-07, TIME-2). A rejection needs a plain-language note, so "Reject hours" stays
 * available but refuses an empty note and says why. Mount it only while a sheet is the target:
 * the note starts empty every time it opens.
 */
import { useId, useState } from "react";

import { ConfirmDialog, cx } from "@/components/ui";
import { apiErrorMessage } from "@/lib/api/client";

import { firstName } from "../corrections/helpers";
import { checkRejectNote, MAX_NOTE_LENGTH } from "./helpers";

export function RejectDialog({
  employeeName,
  busy,
  error,
  onSubmit,
  onCancel,
}: {
  employeeName: string;
  busy: boolean;
  /** The error from the last reject attempt, if any. */
  error: unknown;
  onSubmit: (note: string) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const check = checkRejectNote(note);
  const problem = tried && check.kind === "invalid" ? check.message : undefined;
  const name = firstName(employeeName);

  function confirm() {
    setTried(true);
    if (check.kind === "ok") onSubmit(check.note);
  }

  return (
    <ConfirmDialog
      open
      title={`Send ${name}'s hours back?`}
      confirmLabel={busy ? "Sending back…" : "Send back"}
      busy={busy}
      onConfirm={confirm}
      onCancel={onCancel}
    >
      <div className="flex flex-col gap-2">
        <p className="m-0">
          {name} will see your note and can fix their hours. You can approve them again once they have.
        </p>
        <label htmlFor={id} className="mt-2 text-[13px] font-medium text-ink">
          What needs fixing?
        </label>
        <textarea
          id={id}
          value={note}
          rows={4}
          maxLength={MAX_NOTE_LENGTH + 100}
          required
          aria-required="true"
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? `${id}-error` : `${id}-hint`}
          onChange={(e) => setNote(e.target.value)}
          placeholder="For example: Thursday looks 2 hours short. Check the delivery schedule."
          className={cx(
            "box-border block w-full resize-y rounded-sm border bg-card px-3.5 py-3 text-base text-ink placeholder:text-ink-muted hover:border-ink-soft focus-visible:border-ink",
            problem ? "border-alert shadow-[inset_0_0_0_1px_var(--alert)]" : "border-mark",
          )}
        />
        {problem ? (
          <p id={`${id}-error`} className="m-0 text-[13px] font-medium text-alert">
            {problem}
          </p>
        ) : (
          <p id={`${id}-hint`} className="text-note m-0">
            Required. Write it in plain words.
          </p>
        )}
        {error != null && (
          <p role="alert" className="m-0 text-[13px] font-medium text-alert">
            {apiErrorMessage(error)}
          </p>
        )}
      </div>
    </ConfirmDialog>
  );
}
