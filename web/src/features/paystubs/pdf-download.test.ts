import assert from "node:assert/strict";
import { test } from "node:test";

import {
  NOT_READY_MESSAGE,
  UNAVAILABLE_MESSAGE,
  downloadPaystubPdf,
  filenameFromDisposition,
  pdfFilePath,
  pdfLinkPath,
} from "./pdf-download.ts";

const ID = "6b1f0c3e-0000-4000-8000-000000000001";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function harness(handler: (url: string, call: number) => Response | Promise<Response>) {
  const calls: string[] = [];
  const navigated: string[] = [];
  const saved: { size: number; filename: string }[] = [];
  const deps = {
    fetch: (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      return handler(url, calls.length);
    }) as typeof fetch,
    navigate: (url: string) => navigated.push(url),
    saveFile: (blob: Blob, filename: string) => saved.push({ size: blob.size, filename }),
  };
  return { deps, calls, navigated, saved };
}

test("navigates to the presigned URL", async () => {
  const h = harness(() =>
    json(200, { url: "http://localhost:9100/forte-paystubs/x.pdf?sig=1", expires_at: "x", filename: "a.pdf" }),
  );
  const out = await downloadPaystubPdf(ID, h.deps);
  assert.deepEqual(out, { kind: "opened" });
  assert.deepEqual(h.navigated, ["http://localhost:9100/forte-paystubs/x.pdf?sig=1"]);
  assert.deepEqual(h.calls, [pdfLinkPath(ID)]);
});

test("fetches a fresh link on every attempt (never cached)", async () => {
  let n = 0;
  const h = harness(() => json(200, { url: `http://m/x.pdf?sig=${++n}`, expires_at: "x", filename: "a.pdf" }));
  await downloadPaystubPdf(ID, h.deps);
  await downloadPaystubPdf(ID, h.deps);
  assert.deepEqual(h.navigated, ["http://m/x.pdf?sig=1", "http://m/x.pdf?sig=2"]);
  assert.equal(h.calls.length, 2);
});

test("pdf_not_ready gives the friendly message and does not navigate", async () => {
  const h = harness(() => json(409, { detail: { code: "pdf_not_ready", message: "raw api text" } }));
  const out = await downloadPaystubPdf(ID, h.deps);
  assert.deepEqual(out, { kind: "not_ready", message: NOT_READY_MESSAGE });
  assert.match(NOT_READY_MESSAGE, /still being prepared/);
  assert.deepEqual(h.navigated, []);
  assert.deepEqual(h.calls, [pdfLinkPath(ID)]); // no fallback: the file isn't there either
});

test("network failure on the link request falls back to the streamed file", async () => {
  const h = harness((url) => {
    if (url === pdfLinkPath(ID)) throw new TypeError("Failed to fetch");
    return new Response("%PDF-1.4 fake", {
      status: 200,
      headers: { "content-disposition": 'attachment; filename="Forte-paystub-2026-11-13.pdf"' },
    });
  });
  const out = await downloadPaystubPdf(ID, h.deps);
  assert.deepEqual(out, { kind: "saved" });
  assert.deepEqual(h.calls, [pdfLinkPath(ID), pdfFilePath(ID)]);
  assert.deepEqual(h.saved, [{ size: 13, filename: "Forte-paystub-2026-11-13.pdf" }]);
  assert.deepEqual(h.navigated, []);
});

test("storage_unavailable (503) and other 5xx fall back to the streamed file", async () => {
  for (const status of [503, 502]) {
    const h = harness((url) =>
      url === pdfLinkPath(ID) ? json(status, { detail: { code: "storage_unavailable", message: "m" } }) : new Response("pdf"),
    );
    assert.deepEqual(await downloadPaystubPdf(ID, h.deps), { kind: "saved" });
    assert.equal(h.calls[1], pdfFilePath(ID));
    assert.equal(h.saved[0].filename, "Forte-paystub.pdf"); // no Content-Disposition -> default
  }
});

test("a malformed link reply falls back to the streamed file", async () => {
  const h = harness((url) => (url === pdfLinkPath(ID) ? json(200, { nope: true }) : new Response("pdf")));
  assert.deepEqual(await downloadPaystubPdf(ID, h.deps), { kind: "saved" });
  assert.deepEqual(h.navigated, []);
});

test("fallback failing too reports an error instead of throwing", async () => {
  const unreachable = harness(() => {
    throw new TypeError("Failed to fetch");
  });
  assert.deepEqual(await downloadPaystubPdf(ID, unreachable.deps), { kind: "error", message: UNAVAILABLE_MESSAGE });

  const notReady = harness((url) =>
    url === pdfLinkPath(ID) ? json(503, { detail: { code: "storage_unavailable", message: "m" } }) : json(409, { detail: { code: "pdf_not_ready", message: "m" } }),
  );
  assert.deepEqual(await downloadPaystubPdf(ID, notReady.deps), { kind: "not_ready", message: NOT_READY_MESSAGE });
});

test("auth and not-found errors surface the API message without falling back", async () => {
  const h = harness(() => json(404, { detail: { code: "not_found", message: "We couldn't find that paystub." } }));
  assert.deepEqual(await downloadPaystubPdf(ID, h.deps), { kind: "error", message: "We couldn't find that paystub." });
  assert.equal(h.calls.length, 1);

  const html = harness(() => new Response("<html>", { status: 404 }));
  assert.deepEqual(await downloadPaystubPdf(ID, html.deps), { kind: "error", message: UNAVAILABLE_MESSAGE });
});

test("filenameFromDisposition parses safely", () => {
  assert.equal(filenameFromDisposition('attachment; filename="Forte-paystub-2026-11-13.pdf"'), "Forte-paystub-2026-11-13.pdf");
  assert.equal(filenameFromDisposition(null), "Forte-paystub.pdf");
  assert.equal(filenameFromDisposition('attachment; filename="../../evil.pdf"'), "Forte-paystub.pdf");
});
