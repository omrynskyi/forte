/**
 * Journey 4: off-cycle correction for missed hours.
 *
 * Demo scene: the previous regular run is already PAID and Tomas Weber ($22.00/h) was short 6.5 hours.
 *   1. PM Ana opens the paid run, follows "Fix a mistake" for Tomas, creates the correction run
 *      (6.5 h = $143.00 gross) and submits it for approval.
 *   2. Admin Isabel approves it and the live webhook settles it to Paid.
 *   3. Tomas (phone) sees the original paystub marked "Corrected", opens the linked correction paystub
 *      and downloads its real PDF from MinIO.
 *
 * The correction reason is fixed to "Missed hours" (D11); the UI has no free-text reason field, so the
 * plain-language note on the paystub is the auto-generated memo "Correction: 6.5 missed hours on ...".
 */
import { signInAs } from "./support/auth";
import { resetScene } from "./support/db";
import { expect, test, VIEWPORTS } from "./support/fixtures";

const PM = "ana@larkspur.example";
const ADMIN = "isabel@larkspur.example";
const TOMAS = "tomas@larkspur.example";

test.describe.serial("Journey 4: corrections", () => {
  let correctionRunUrl = "";
  let originalRunUrl = "";

  test.beforeAll(() => {
    resetScene("demo");
  });

  test("Payroll Manager creates and submits a correction for Tomas Weber", async ({ page }) => {
    await page.setViewportSize(VIEWPORTS.desktop);
    await signInAs(page, PM, "/corrections");

    // Nothing has been corrected yet; the empty state points back to the payroll runs.
    await expect(page.getByRole("heading", { level: 1, name: "Corrections" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "No corrections yet" })).toBeVisible();
    await page.getByRole("link", { name: "Go to payroll" }).click();
    await expect(page).toHaveURL(/\/payroll$/);

    // Open the already-paid regular run.
    const paidRow = page.getByRole("row").filter({ hasText: "Regular" }).filter({ hasText: "Paid" }).first();
    await expect(paidRow).toBeVisible();
    await paidRow.getByRole("link").click();
    await expect(page).toHaveURL(/\/payroll\/runs\/[^/]+$/);
    originalRunUrl = page.url();
    await expect(page.getByRole("heading", { level: 2, name: "Pay in this run" })).toBeVisible();

    // "Fix a mistake" is offered for hourly Tomas.
    await page.getByRole("link", { name: /Fix a mistake.*Tomas Weber/ }).click();
    await expect(page).toHaveURL(/\/corrections\/new\?item=/);
    await expect(page.getByRole("heading", { level: 1, name: "Fix a mistake" })).toBeVisible();
    const original = page.locator("section").filter({ hasText: "Original paycheck" }).first();
    await expect(original).toContainText("Tomas Weber");
    await expect(original).toContainText("Locked. This paycheck stays exactly as it was approved.");

    // Missed hours is the only reason, so it's stated, not a one-option field (C3); the rate comes
    // from pay history and is read-only.
    await expect(page.getByRole("heading", { level: 2, name: "Missed hours" })).toBeVisible();
    await expect(page.getByLabel("Reason")).toHaveCount(0);
    await expect(page.getByLabel("Rate")).toHaveValue("$22.00 an hour");
    await expect(page.getByLabel("Rate")).toHaveJSProperty("readOnly", true);

    // Nothing entered yet: no way to create the correction.
    const create = page.getByRole("button", { name: "Create correction" });
    await expect(create).toBeDisabled();
    await expect(page.getByText("Enter the hours to see the pay")).toBeVisible();

    // Inline validation: garbage, then zero, both block creation with a plain message.
    const hours = page.getByLabel("Hours owed");
    await hours.fill("abc");
    await hours.blur();
    await expect(page.getByText("Enter hours like 6.5 or 6:30.", { exact: true })).toBeVisible();
    await expect(create).toBeDisabled();

    await hours.fill("0");
    await hours.blur();
    await expect(page.getByText("Hours owed must be more than zero.")).toBeVisible();
    await expect(create).toBeDisabled();

    // The missed 6.5 hours: live preview shows 6.5 h x $22.00 = $143.00 earned.
    await hours.fill("6.5");
    await hours.blur();
    await expect(page.getByText("Enter hours like 6.5 or 6:30.", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Hours owed must be more than zero.")).toHaveCount(0);
    const preview = page.locator('[aria-live="polite"]').filter({ hasText: "Earned" });
    await expect(preview).toContainText("$143.00");
    await expect(preview).toContainText("Tomas takes home");
    await expect(page.getByText(/73\.5 hours, short by 6\.5/)).toBeVisible();
    await expect(create).toBeEnabled();

    // Create it: the correction run opens as an off-cycle draft with Tomas's adjustment.
    await create.click();
    await expect(page).toHaveURL(/\/payroll\/runs\/[^/]+$/);
    await expect(page).not.toHaveURL(originalRunUrl);
    correctionRunUrl = page.url();

    // Titled for what it is, not "Payroll for <date>" (C4).
    await expect(page.getByRole("heading", { level: 1, name: "Correction for Tomas Weber" })).toBeVisible();
    await expect(page.getByText("Separate payment", { exact: true })).toBeVisible();
    const row = page.getByRole("row").filter({ hasText: "Tomas Weber" });
    await expect(row).toBeVisible();
    await expect(row).toContainText("Correction: 6.5 missed hours");
    await expect(row).toContainText("$143.00");
    await expect(page.getByRole("heading", { level: 2, name: "Before you submit" })).toBeVisible();

    // Submit for approval; hours lock and the run waits for an Admin.
    await page.getByRole("button", { name: "Submit for approval" }).click();
    await expect(page.getByText(/Hours are locked\. An Admin who didn't submit it reviews and approves it/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Submit for approval" })).toHaveCount(0);
    await expect(page.getByText(/submitted by Ana Lindqvist/)).toBeVisible();

    // It now shows in the corrections list as waiting for approval.
    await page.goto("/corrections");
    const listRow = page.getByRole("row").filter({ hasText: "Tomas Weber" });
    await expect(listRow).toContainText("Waiting for approval");
    await expect(listRow).toContainText("6.5 hours at $22.00 an hour");
  });

  test("Admin approves the correction run and it settles to Paid", async ({ page }) => {
    await page.setViewportSize(VIEWPORTS.desktop);
    expect(correctionRunUrl, "test 1 must have created the correction run").not.toBe("");
    await signInAs(page, ADMIN, correctionRunUrl);

    await expect(page.getByRole("region", { name: "Approve payroll" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Correction for Tomas Weber" })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: "Tomas Weber" })).toContainText("$143.00");

    // Isabel did not submit this run, so she can approve it.
    await page.getByRole("button", { name: "Approve payroll" }).click();

    // The live 1 s poll follows the mock payments webhook through Processing to Paid.
    await expect(page.getByRole("status").filter({ hasText: "Payroll is paid" })).toBeVisible({ timeout: 45_000 });
    await expect(page.getByText(/approved by Isabel\./)).toBeVisible();

    // The corrections list shows the finished correction.
    await page.goto("/corrections");
    const listRow = page.getByRole("row").filter({ hasText: "Tomas Weber" });
    await expect(listRow).toHaveCount(1);
    await expect(listRow).toContainText("Paid");
    await expect(listRow).toContainText("6.5 hours at $22.00 an hour");
    await expect(listRow).toContainText("$143.00");
    await expect(listRow.getByRole("link", { name: /Open run/ })).toHaveAttribute(
      "href",
      new URL(correctionRunUrl).pathname,
    );
  });

  test("Tomas sees the correction badge, opens the correction paystub and downloads its PDF on a phone", async ({
    page,
  }) => {
    await page.setViewportSize(VIEWPORTS.phone);
    await signInAs(page, TOMAS, "/me/paystubs");

    await expect(page.getByRole("heading", { level: 1, name: "Paystubs" })).toBeVisible();
    const stubs = page.getByRole("list", { name: "Paystubs" }).getByRole("listitem");

    // Both stubs: the original with a "Corrected" badge, and the new correction paystub.
    const originalStub = stubs.filter({ has: page.getByText("Corrected", { exact: true }) });
    const correctionStub = stubs.filter({ has: page.getByText("Correction", { exact: true }) });
    await expect(originalStub).toHaveCount(1);
    await expect(correctionStub).toHaveCount(1);
    await expect(correctionStub).toContainText("$");

    // No horizontal overflow on the phone.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    // The original paystub points to the correction.
    await originalStub.getByRole("link").click();
    await expect(page).toHaveURL(/\/me\/paystubs\/[^/]+$/);
    const originalDetailUrl = page.url();
    await expect(page.getByRole("heading", { level: 1, name: /^Pay for / })).toBeVisible();
    const status = page.getByRole("region", { name: "Correction status" });
    await expect(status).toBeVisible();
    await expect(status).toContainText("A correction was opened for this paycheck.");
    await expect(status).toContainText("Missed hours: 6.5 hours");
    await expect(status).toContainText("additional payment · Paid");

    // Follow it to the correction paystub.
    await status.getByRole("link", { name: "See the correction paystub" }).click();
    await expect(page).not.toHaveURL(originalDetailUrl);
    await expect(page).toHaveURL(/\/me\/paystubs\/[^/]+$/);
    const correctionItemId = new URL(page.url()).pathname.split("/").pop() ?? "";
    expect(correctionItemId).not.toBe("");

    // Plain-language breakdown of the correction pay.
    await expect(page.getByRole("heading", { level: 1, name: /^Pay for / })).toBeVisible();
    await expect(page.getByText("Correction", { exact: true }).first()).toBeVisible();
    const short = page.getByRole("region", { name: "In short" });
    await expect(short).toContainText("Note from payroll: Correction: 6.5 missed hours");
    // The employer/employee details sit last, inside the standard paystub (EP3).
    await page.getByRole("button", { name: "Show the standard paystub" }).click();
    await expect(page.getByText("Type of pay")).toBeVisible();
    const breakdown = page.getByRole("region", { name: "Where it went" });
    await expect(breakdown).toContainText("$143.00");
    await expect(breakdown).toContainText("Total taken out");
    await expect(breakdown).toContainText("You take home");
    await expect(page.getByText(/Sent to the account ending \d{4} on /)).toBeVisible();

    // It links back to the original paycheck it corrects.
    const back = page.getByRole("region", { name: "Correction status" });
    await expect(back).toContainText("Earlier paycheck");
    await expect(back).toContainText("additional pay");
    await expect(back.getByRole("link", { name: "See the original paystub" })).toHaveAttribute(
      "href",
      new URL(originalDetailUrl).pathname,
    );

    // Download PDF: capture the presigned link the app gets, then read the real bytes from MinIO.
    let presignedUrl = "";
    await page.route(`**/api/me/paystubs/${correctionItemId}/pdf`, async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as { url?: string };
      presignedUrl = body.url ?? "";
      await route.fulfill({ response, json: body });
    });
    const download = page.getByRole("button", { name: "Download PDF" });
    await expect(download).toBeVisible();
    await download.click();
    await expect.poll(() => presignedUrl, { message: "app should receive a presigned PDF link" }).not.toBe("");

    const pdf = await page.request.get(presignedUrl);
    expect(pdf.ok(), `presigned PDF fetch failed: ${pdf.status()}`).toBeTruthy();
    const bytes = await pdf.body();
    expect(bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(bytes.length).toBeGreaterThan(500);

    // The same-auth streaming route (the app's fallback) serves the identical document.
    const streamed = await page.request.get(`/api/me/paystubs/${correctionItemId}/pdf/file`);
    expect(streamed.ok()).toBeTruthy();
    expect((await streamed.body()).subarray(0, 5).toString("latin1")).toBe("%PDF-");
  });
});
