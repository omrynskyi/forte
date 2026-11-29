// D-06: the download flow behind <PaystubPdfButton>, kept free of React so it can be unit tested.
//
// D16: GET /api/me/paystubs/{id}/pdf returns a 60-second presigned URL. We fetch it fresh on every
// click (never cache it) and navigate straight to it. If we can't get or use a link (network
// failure, storage unavailable, malformed reply) we fall back to the same-auth streaming route
// /api/me/paystubs/{id}/pdf/file, which the API serves itself.
//
// No "@/..." imports at runtime: node's test runner doesn't resolve the alias.

export type DownloadOutcome =
  | { kind: "opened" } // navigated to the presigned URL
  | { kind: "saved" } // fell back to the streamed file and saved it
  | { kind: "not_ready"; message: string } // pdf_not_ready: still being prepared
  | { kind: "error"; message: string };

export type DownloadDeps = {
  fetch: typeof fetch;
  /** window.location.assign */
  navigate: (url: string) => void;
  /** Hand the streamed PDF to the browser as a file download. */
  saveFile: (blob: Blob, filename: string) => void;
};

export const NOT_READY_MESSAGE = "Your PDF is still being prepared. Try again in a moment.";
export const UNAVAILABLE_MESSAGE = "We couldn't download your PDF right now. Please try again in a moment.";

export const pdfLinkPath = (itemId: string) => `/api/me/paystubs/${encodeURIComponent(itemId)}/pdf`;
export const pdfFilePath = (itemId: string) => `${pdfLinkPath(itemId)}/file`;

const REQUEST_INIT: RequestInit = { credentials: "include", cache: "no-store" };

type ErrorDetail = { code?: string; message?: string };

async function errorDetail(res: Response): Promise<ErrorDetail> {
  try {
    const body = (await res.json()) as { detail?: unknown };
    const d = body?.detail;
    if (d && typeof d === "object" && !Array.isArray(d)) return d as ErrorDetail;
  } catch {
    // not JSON (e.g. a proxy error page)
  }
  return {};
}

/** Pull the filename out of a Content-Disposition header, with a safe default. */
export function filenameFromDisposition(header: string | null | undefined): string {
  const match = header?.match(/filename="?([^";]+)"?/i);
  const name = match?.[1]?.trim();
  return name && /^[\w.\- ]+$/.test(name) ? name : "Forte-paystub.pdf";
}

/** Failures worth retrying through the API-streamed route rather than telling the user. */
function shouldFallBack(status: number, code: string | undefined): boolean {
  return code === "storage_unavailable" || status >= 500;
}

async function fallbackDownload(itemId: string, deps: DownloadDeps): Promise<DownloadOutcome> {
  let res: Response;
  try {
    res = await deps.fetch(pdfFilePath(itemId), REQUEST_INIT);
  } catch {
    return { kind: "error", message: UNAVAILABLE_MESSAGE };
  }
  if (!res.ok) {
    const detail = await errorDetail(res);
    if (detail.code === "pdf_not_ready") return { kind: "not_ready", message: NOT_READY_MESSAGE };
    return { kind: "error", message: detail.message || UNAVAILABLE_MESSAGE };
  }
  try {
    const blob = await res.blob();
    deps.saveFile(blob, filenameFromDisposition(res.headers.get("content-disposition")));
    return { kind: "saved" };
  } catch {
    return { kind: "error", message: UNAVAILABLE_MESSAGE };
  }
}

/** Run one download attempt. Always fetches a fresh presigned link: it expires in 60 seconds. */
export async function downloadPaystubPdf(itemId: string, deps: DownloadDeps): Promise<DownloadOutcome> {
  let res: Response;
  try {
    res = await deps.fetch(pdfLinkPath(itemId), REQUEST_INIT);
  } catch {
    return fallbackDownload(itemId, deps); // network failure
  }

  if (res.ok) {
    let url: unknown;
    try {
      url = ((await res.json()) as { url?: unknown }).url;
    } catch {
      return fallbackDownload(itemId, deps);
    }
    if (typeof url !== "string" || url === "") return fallbackDownload(itemId, deps);
    deps.navigate(url);
    return { kind: "opened" };
  }

  const detail = await errorDetail(res);
  if (detail.code === "pdf_not_ready") return { kind: "not_ready", message: NOT_READY_MESSAGE };
  if (shouldFallBack(res.status, detail.code)) return fallbackDownload(itemId, deps);
  return { kind: "error", message: detail.message || UNAVAILABLE_MESSAGE };
}

/** Browser implementation of saveFile: an object URL clicked through a temporary <a download>. */
export function saveBlobInBrowser(blob: Blob, filename: string): void {
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}
