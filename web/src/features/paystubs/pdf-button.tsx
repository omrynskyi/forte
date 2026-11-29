"use client";

// Task D-06 owns this file. D-05 (paystub detail) and D-07 (former employee view) render it.
// Behavior (D16): only when paystub.pdf_available; GET /api/me/paystubs/{item_id}/pdf returns a
// 60-second presigned URL -> window.location.assign(url). On code "pdf_not_ready" say the PDF is
// still being prepared. If the presigned host is unreachable, fall back to the streaming route
// /api/me/paystubs/{item_id}/pdf/file (same auth, served by the API).
// The link is fetched on every click and never cached (it expires in a minute). The flow itself
// lives in pdf-download.ts.
import { useRef, useState } from "react";

import { Button } from "@/components/ui";
import type { Schemas } from "@/lib/api/client";

import { downloadPaystubPdf, saveBlobInBrowser } from "./pdf-download";
import type { DownloadOutcome } from "./pdf-download";

type Notice = Extract<DownloadOutcome, { kind: "not_ready" | "error" }>;

export function PaystubPdfButton({ paystub }: { paystub: Schemas["PaystubSummary"] }) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const inFlight = useRef(false); // guards a double tap before React re-renders the disabled state

  if (!paystub.pdf_available) return null;

  async function onClick() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const outcome = await downloadPaystubPdf(paystub.id, {
        fetch: (input, init) => window.fetch(input, init),
        navigate: (url) => window.location.assign(url),
        saveFile: saveBlobInBrowser,
      });
      if (outcome.kind === "not_ready" || outcome.kind === "error") setNotice(outcome);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-start gap-3">
      <Button variant="secondary" onClick={onClick} disabled={busy} aria-busy={busy}>
        {busy ? "Getting your PDF…" : "Download PDF"}
      </Button>
      <p
        role={notice?.kind === "error" ? "alert" : "status"}
        className={notice ? "text-note m-0 text-ink-soft" : "sr-only"}
      >
        {notice?.message ?? ""}
      </p>
    </div>
  );
}
