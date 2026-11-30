/**
 * Journey 3: regular payroll run -> locked hours -> preview paystub -> Admin approval ->
 * live Processing -> Paid (mock payments webhook) -> plain-language paystub -> real MinIO PDF.
 *
 * Runs serially against the `demo` scene (Larkspur Bakery). Every step builds on the previous one:
 * Ana (Payroll Manager) approves Tomas's hours and submits the run, Devon sees a preview paystub,
 * Isabel (Admin) approves and watches the run settle, then Devon opens the final paystub and
 * downloads its PDF from MinIO.
 *
 * Seed facts this file relies on (api/app/seed/scenes.py): Devon is hourly at $24.50 with 80.0
 * approved hours -> $1,960.00 gross / $1,470.98 take home; Tomas is hourly at $22.00 with 72.0 hours
 * waiting for approval -> $1,584.00 gross; Jun, Marisol, Priya and Ana make up the rest of the run.
 */
import { readFileSync } from "node:fs";

import { expect, test, VIEWPORTS } from "./support/fixtures";
import { signInAs } from "./support/auth";
import { resetScene } from "./support/db";

const PM = "ana@larkspur.example";
const ADMIN = "isabel@larkspur.example";
const EMPLOYEE = "devon@larkspur.example";

const DEVON_GROSS = "$1,960.00";
const DEVON_NET = "$1,470.98";

const RUN_URL = /\/payroll\/runs\/[0-9a-f-]{36}$/;

test.describe.serial("Journey 3: payroll run, approval and paystub", () => {
  // State handed from one scenario to the next.
  let runUrl = "";
  let runId = "";
  let itemId = "";

  test.beforeAll(() => {
    test.setTimeout(120_000);
    resetScene("demo");
  });

  test("PM approves hours, previews and submits the regular run, and hours lock", async ({
    page,
  }) => {
    await page.setViewportSize(VIEWPORTS.desktop);

    // --- Approve Tomas's open timesheet so his hourly hours count in the run.
    await signInAs(page, PM, "/timesheets");
    await expect(page.getByRole("heading", { level: 1, name: /^Hours for / })).toBeVisible();

    const submittedPeriod = await page.getByRole("combobox", { name: "Pay period" }).inputValue();
    const tomasRow = page.locator("tbody", { hasText: "Tomas Weber" });
    await expect(tomasRow.getByText("Needs approval")).toBeVisible();
    await tomasRow.getByRole("button", { name: "Approve Tomas's hours" }).click();
    await expect(tomasRow.getByText("Approved", { exact: true })).toBeVisible();
    // Rosa (not onboarded yet, 0.0 hours) keeps her own pending sheet; Tomas's is settled.
    await expect(tomasRow.getByRole("button", { name: /^Approve/ })).toHaveCount(0);

    // --- Create the regular run for the open pay period.
    await page.goto("/payroll");
    await expect(page.getByRole("heading", { level: 1, name: "Payroll" })).toBeVisible();
    await page.getByRole("button", { name: /^Start .* payroll$/ }).click();
    await expect(page).toHaveURL(RUN_URL);
    runUrl = page.url();
    runId = runUrl.split("/").pop() ?? "";
    expect(runId).toMatch(/^[0-9a-f-]{36}$/);

    // --- Preview: draft state, checks, per-employee rows and company cost.
    await expect(page.getByRole("heading", { level: 1, name: /^Payroll for / })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Preview" })).toBeVisible();
    await expect(
      page.getByRole("list", { name: "Run progress" }).locator('[aria-current="step"]'),
    ).toHaveText("Draft");
    // Only Rosa's empty sheet (she is not onboarded, so she is left out of the run) is still open.
    await expect(page.getByText(/1 hourly timesheet isn't approved yet/)).toBeVisible();
    await expect(page.getByText("6 people are ready to be paid.")).toBeVisible();
    // Everyone left out is one line, not a sentence each (R3).
    await expect(page.getByText(/Rosa Delgado and Sam Whitfield aren't in this payroll\./)).toBeVisible();

    const table = page.getByRole("table", { name: "Pay for each employee in this run" });
    for (const name of [
      "Devon Park",
      "Tomas Weber",
      "Jun Okafor",
      "Marisol Vega",
      "Priya Raman",
      "Ana Lindqvist",
    ]) {
      await expect(table.getByRole("row", { name: new RegExp(name) })).toBeVisible();
    }
    const devonPreview = table.getByRole("row", { name: /Devon Park/ });
    await expect(devonPreview).toContainText("80.0 hours at $24.50");
    await expect(devonPreview.getByRole("cell", { name: DEVON_GROSS })).toBeVisible();
    await expect(devonPreview.getByRole("cell", { name: DEVON_NET })).toBeVisible();
    const tomasPreview = table.getByRole("row", { name: /Tomas Weber/ });
    await expect(tomasPreview).toContainText("72.0 hours at $22.00");
    await expect(tomasPreview.getByRole("cell", { name: "$1,584.00" }).first()).toBeVisible();
    await expect(table.getByRole("row", { name: /^Total for 6 people/ })).toContainText(
      "$13,344.00",
    );

    const cost = page.getByRole("region", { name: "Company cost" });
    await expect(cost.getByText("Gross pay")).toBeVisible();
    await expect(cost.getByText("Employer taxes")).toBeVisible();
    await expect(cost.getByText("Total cash needed")).toBeVisible();
    await expect(cost.locator("dl")).toContainText("$13,344.00");
    await expect(cost.getByText(/is take-home pay and/)).toBeVisible();

    // --- Submit for approval.
    await page.getByRole("button", { name: "Submit for approval" }).click();
    await expect(
      page.getByText(/Hours are locked\. An Admin who didn't submit it reviews and approves it/),
    ).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Pay in this run" })).toBeVisible();
    await expect(page.getByText("Submitted", { exact: true }).first()).toBeVisible();
    const tracker = page.getByRole("list", { name: "Run progress" });
    await expect(tracker.locator('[aria-current="step"]')).toHaveText("Submitted");
    await expect(page.getByText(/submitted by Ana Lindqvist/)).toBeVisible();

    // --- The submitter (a Payroll Manager) cannot approve: no Approve button, and the API refuses.
    await expect(page.getByRole("button", { name: /^Approve payroll/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Submit for approval/ })).toHaveCount(0);
    const forbidden = await page.request.post(`/api/runs/${runId}/approve`, { data: {} });
    expect(forbidden.status()).toBe(403);

    // --- Timesheets for the period are now locked and read-only.
    await page.goto("/timesheets");
    await expect(page.getByRole("heading", { level: 1, name: /^Hours for / })).toBeVisible();
    await page.getByRole("combobox", { name: "Pay period" }).selectOption(submittedPeriod);
    await expect(page.getByText("These hours are locked")).toBeVisible();
    await expect(
      page.getByText(/Payroll for this period was submitted, so its hours are locked/),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Open the payroll run" })).toHaveAttribute(
      "href",
      new URL(runUrl).pathname,
    );
    await expect(page.getByRole("button", { name: /^Approve/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Send back/ })).toHaveCount(0);
    await expect(
      page.locator("tbody", { hasText: "Tomas Weber" }).getByText("Locked", { exact: true }),
    ).toBeVisible();
  });

  test("employee sees the upcoming Preview paystub on the phone", async ({ page }) => {
    await page.setViewportSize(VIEWPORTS.phone);

    await signInAs(page, EMPLOYEE, "/me");
    await expect(page.getByRole("heading", { level: 1, name: "Hi, Devon" })).toBeVisible();
    await expect(page.getByText(/^Next payday, /)).toBeVisible();
    await expect(page.getByText(DEVON_NET).first()).toBeVisible();
    await expect(
      page.getByText("You take home. This is a preview. It becomes final once payroll is paid."),
    ).toBeVisible();
    const howItAdds = page.getByRole("link", { name: "See how it adds up" });
    await expect(howItAdds).toBeVisible();

    await page.goto("/me/paystubs");
    await expect(page.getByRole("heading", { level: 1, name: "Paystubs" })).toBeVisible();
    const stubs = page.getByRole("list", { name: "Paystubs" });
    const previewStub = stubs.getByRole("listitem").filter({ hasText: "Preview" });
    await expect(previewStub).toHaveCount(1);
    await expect(previewStub).toContainText(DEVON_NET);
    await expect(previewStub).toContainText("take home");
    // Previews come first in the list.
    await expect(stubs.getByRole("listitem").first()).toContainText("Preview");

    const href = await previewStub.getByRole("link").getAttribute("href");
    expect(href).toMatch(/^\/me\/paystubs\/[0-9a-f-]{36}$/);
    itemId = href!.split("/").pop()!;

    await previewStub.getByRole("link").click();
    await expect(page).toHaveURL(new RegExp(`/me/paystubs/${itemId}$`));
    await expect(page.getByText("This is a preview. It becomes final once payroll is paid.")).toBeVisible();
    await expect(page.getByText("Will be sent to the account ending 3347")).toBeVisible();
    // Previews have no stored PDF yet.
    await expect(page.getByRole("button", { name: "Download PDF" })).toHaveCount(0);
  });

  test("Admin approves the run and watches it go Processing -> Paid", async ({ page }) => {
    await page.setViewportSize(VIEWPORTS.desktop);

    await signInAs(page, ADMIN, "/admin");
    await expect(page.getByRole("heading", { level: 1, name: /^Payroll for / })).toBeVisible();

    // Deadline countdown and the run waiting for approval.
    await expect(page.getByText(/Approve by/).first()).toBeVisible();
    await expect(page.getByText(/Approve today|Approve now|Time left to approve/).first()).toBeAttached();
    await expect(page.getByText(/until the cutoff/)).toBeAttached();
    await expect(page.getByText(/Submitted .*Hours are locked/)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Waiting for your approval" })).toBeVisible();

    await page.getByRole("link", { name: "Review and approve" }).click();
    await expect(page).toHaveURL(runUrl);

    // Review panel: what leaves the bank account, and the cutoff countdown.
    const panel = page.getByRole("region", { name: "Approve payroll" });
    await expect(panel.getByRole("heading", { name: "What leaves your bank account" })).toBeVisible();
    await expect(panel.getByText("Approved runs lock")).toBeVisible();
    await expect(panel.getByText("Total", { exact: true })).toBeVisible();
    await expect(panel.getByRole("button", { name: "Cancel payroll" })).toBeVisible();

    // Isabel did not submit the run, so she can approve it. Approve has no confirmation step.
    await panel.getByRole("button", { name: "Approve payroll" }).click();

    // The mock payments provider settles via webhook about a second later; the page polls every 1s.
    const progress = page.getByRole("region", { name: "Payment progress" });
    const paid = page.getByRole("region", { name: "Payment result" });
    await expect(progress.or(paid)).toBeVisible();
    // The "Payroll is paid" <h2> carries role="status", so it is found by that role.
    await expect(paid.getByRole("status")).toHaveText("Payroll is paid", {
      timeout: 30_000,
    });
    await expect(paid.getByText(/went to 6 people/)).toBeVisible();
    // Past steps aren't repeated once the run is paid (D3).
    await expect(paid.getByRole("list", { name: "Payment steps" })).toHaveCount(0);
    await expect(page.getByRole("list", { name: "Run progress" }).locator('[aria-current="step"]')).toHaveText(
      "Paid",
    );
    await expect(page.getByText(/Paid payroll never changes/)).toBeVisible();
    // Isabel has no employee record, so the API names her from her email (G11), never the raw email.
    await expect(page.getByText(/approved by Isabel\./)).toBeVisible();
    await expect(page.getByText(/isabel@larkspur\.example/)).toHaveCount(0);

    // The runs list and the Admin home both reflect the settled run.
    await page.goto("/payroll");
    await expect(
      page.getByRole("table", { name: /^Payroll runs/ }).getByRole("row", { name: /Regular/ }).first(),
    ).toContainText("Paid");
    await page.goto("/admin");
    await expect(page.getByRole("heading", { level: 1, name: /^Payroll/ })).toBeVisible();
    await expect(page.getByRole("link", { name: "Review and approve" })).toHaveCount(0);
    await expect(page.getByText(/Submitted .*Hours are locked/)).toHaveCount(0);
  });

  test("employee reads the final plain-language paystub and downloads a real PDF", async ({
    page,
  }) => {
    await page.setViewportSize(VIEWPORTS.phone);

    await signInAs(page, EMPLOYEE, "/me/paystubs");
    await expect(page.getByRole("heading", { level: 1, name: "Paystubs" })).toBeVisible();

    // The preview became a real paystub: no Preview pill anywhere, newest pay date first.
    const stubs = page.getByRole("list", { name: "Paystubs" });
    await expect(stubs.getByText("Preview")).toHaveCount(0);
    const newest = stubs.getByRole("listitem").first();
    await expect(newest).toContainText(DEVON_NET);
    await expect(newest).toContainText("Paid");
    await newest.getByRole("link").click();

    // Same item the preview showed (previews are the run item, finalised in place).
    await expect(page).toHaveURL(new RegExp(`/me/paystubs/${itemId}$`));
    await expect(page.getByRole("heading", { level: 1, name: /^Pay for / })).toBeVisible();
    await expect(page.getByText("This is a preview.")).toHaveCount(0);

    // Plain-language summary.
    const summary = page.getByRole("region", { name: "In short" });
    await expect(summary).toContainText(`You earned ${DEVON_GROSS} for 80.0 hours at $24.50 an hour.`);
    await expect(summary).toContainText(`You take home ${DEVON_NET}.`);
    await expect(page.getByText(/^Sent to the account ending 3347 on /)).toBeVisible();

    const breakdown = page.getByRole("region", { name: "Where it went" });
    await expect(breakdown).toContainText("Gross pay");
    await expect(breakdown).toContainText(DEVON_GROSS);
    await expect(breakdown).toContainText("Everything you earned this pay period");
    await expect(breakdown).toContainText("Federal income tax");
    await expect(breakdown).toContainText("Based on your W-4");
    await expect(breakdown).toContainText("Social Security");
    await expect(breakdown).toContainText("Medicare");
    await expect(breakdown).toContainText("California income tax");
    await expect(breakdown).toContainText("California disability insurance");
    await expect(breakdown).toContainText("You take home");
    await expect(breakdown).toContainText(DEVON_NET);

    // Standard paystub table is opt-in.
    const toggle = page.getByRole("button", { name: "Show the standard paystub" });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(page.getByRole("button", { name: "Hide the standard paystub" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    const standard = page.getByRole("table", { name: /^Standard paystub/ });
    await expect(standard).toBeVisible();
    for (const label of [
      "Gross pay",
      "Federal income tax",
      "Social Security",
      "Medicare",
      "California income tax",
      "California disability insurance",
    ]) {
      await expect(standard.getByRole("rowheader", { name: label })).toBeVisible();
    }
    await expect(standard.getByRole("row", { name: /^Gross pay/ })).toContainText(DEVON_GROSS);
    await expect(standard.getByRole("row", { name: /^Federal income tax/ })).toContainText("-$");
    await expect(standard.getByRole("row", { name: /^Net pay/ })).toContainText(DEVON_NET);

    // --- Download PDF: the app fetches a fresh 60s presigned MinIO URL and navigates to it.
    const pdfLink = page.waitForResponse(
      (r) =>
        r.request().method() === "GET" &&
        new URL(r.url()).pathname === `/api/me/paystubs/${itemId}/pdf`,
    );
    const download = page.waitForEvent("download", { timeout: 20_000 }).catch(() => null);
    await page.getByRole("button", { name: "Download PDF" }).click();

    const linkRes = await pdfLink;
    expect(linkRes.status()).toBe(200);
    const { url } = (await linkRes.json()) as { url: string };
    const presigned = new URL(url);
    expect(presigned.port).toBe("9100"); // MinIO, not the API
    expect(presigned.searchParams.has("X-Amz-Signature")).toBeTruthy();

    // The presigned URL serves the stored PDF itself.
    const minio = await page.request.get(url);
    expect(minio.status()).toBe(200);
    expect(minio.headers()["content-type"]).toContain("application/pdf");
    const bytes = await minio.body();
    expect(bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(bytes.length).toBeGreaterThan(1000);
    expect(bytes.subarray(-1024).toString("latin1")).toContain("%%EOF");

    // And the browser really received that file as a download (headless Chromium saves PDFs).
    const saved = await download;
    expect(saved, "navigating to the presigned URL should trigger a file download").not.toBeNull();
    expect(saved!.url()).toBe(url);
    const path = await saved!.path();
    expect(path).toBeTruthy();
    const body = readFileSync(path);
    expect(body.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(body.equals(bytes)).toBe(true);
  });
});
