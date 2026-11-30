import { signInAs } from "./support/auth";
import { resetScene } from "./support/db";
import { expect, test, VIEWPORTS } from "./support/fixtures";

/**
 * Journey 5: End employment + California final paycheck run -> Paid -> Former employee
 * read-only phone view + PDF -> History and audit (Admin + scoped Payroll Manager), no PII.
 */

const PM_EMAIL = "ana@larkspur.example";
const ADMIN_EMAIL = "isabel@larkspur.example";
const JUN_EMAIL = "jun@larkspur.example";

const SSN_PATTERN = /\b\d{3}-\d{2}-\d{4}\b/;

test.describe.serial("Journey 5: termination, former employee, history and audit", () => {
  let runUrl = "";

  test.beforeAll(({}, testInfo) => {
    testInfo.setTimeout(180_000);
    resetScene("demo_paid");
  });

  test("Payroll Manager ends Jun's employment and submits the final paycheck run", async ({ page }) => {
    await page.setViewportSize(VIEWPORTS.desktop);
    await signInAs(page, PM_EMAIL, "/employees");

    await page.getByRole("link", { name: "Jun Okafor" }).click();
    await expect(page).toHaveURL(/\/employees\/[0-9a-f-]+$/);
    await expect(page.getByRole("heading", { name: "End employment", level: 2 })).toBeVisible();

    await page.getByRole("button", { name: /^End employment/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "End Jun's employment" })).toBeVisible();

    await dialog.getByLabel("They are leaving, with 72 hours' notice or more").check();
    await expect(dialog.getByText(/California final pay is due/)).toBeVisible();
    await expect(
      dialog.getByText(/gave at least 72 hours' notice, so California requires final pay on their last day/),
    ).toBeVisible();

    await dialog.getByRole("button", { name: "End employment" }).click();

    await expect(page.getByText(/Employment ended\. Final pay is due/)).toBeVisible();
    await page.getByRole("link", { name: "Open the final paycheck run" }).click();
    await expect(page).toHaveURL(/\/payroll\/runs\/[0-9a-f-]+$/);
    runUrl = new URL(page.url()).pathname;

    await expect(page.getByRole("heading", { level: 1, name: /^Payroll for / })).toBeVisible();
    await page.getByRole("button", { name: "Submit for approval" }).click();
    await expect(page.getByRole("button", { name: "Submit for approval" })).toHaveCount(0);
    await expect(page.getByText(/submitted by/i).first()).toBeVisible();
  });

  test("Admin approves the final paycheck run and it settles to Paid", async ({ page }) => {
    expect(runUrl, "previous test must capture the final run URL").not.toBe("");
    await page.setViewportSize(VIEWPORTS.desktop);
    await signInAs(page, ADMIN_EMAIL, runUrl);

    await expect(page.getByRole("heading", { name: "What leaves your bank account" })).toBeVisible();
    await page.getByRole("button", { name: "Approve payroll" }).click();

    // Live webhook: Approved -> Processing -> Paid (mock payout delay is 1s in E2E).
    await expect(page.getByRole("status").filter({ hasText: "Payroll is paid" })).toBeVisible({ timeout: 45_000 });

    await page.goto("/employees");
    const jun = page.getByRole("row", { name: /Jun Okafor/ });
    await expect(jun).toBeVisible();
    await expect(jun.getByText("Former", { exact: true })).toBeVisible();
  });

  test("Former employee sees a read-only phone view, is guarded, and downloads a PDF", async ({ page }) => {
    await page.setViewportSize(VIEWPORTS.phone);
    await signInAs(page, JUN_EMAIL, "/me");

    await expect(page).toHaveURL(/\/me\/former$/);
    await expect(page.getByRole("heading", { level: 1, name: "Your documents." })).toBeVisible();
    await expect(page.getByText(/Your time at .* ended/)).toBeVisible();
    await expect(page.getByText(/Your details are read-only now/)).toBeVisible();

    const stubs = page.getByRole("list", { name: "Paystubs" });
    await expect(stubs.getByRole("listitem").first()).toBeVisible();
    await expect(stubs.getByText("Final paycheck", { exact: true })).toBeVisible();
    // Earlier paid paystubs are still there too.
    expect(await stubs.getByRole("listitem").count()).toBeGreaterThanOrEqual(2);

    // Route guards: everything but /me/former and paystubs bounces back.
    await page.goto("/me/hours");
    await expect(page).toHaveURL(/\/me\/former$/);
    await page.goto("/me/account");
    await expect(page).toHaveURL(/\/me\/former$/);

    // Open the final paycheck (listed first on its pay date) and download its PDF.
    await stubs.getByRole("listitem").filter({ hasText: "Final paycheck" }).getByRole("link", { name: /^Open paystub/ }).click();
    await expect(page).toHaveURL(/\/me\/paystubs\/[0-9a-f-]+$/);
    await expect(page.getByRole("heading", { level: 1, name: /^Pay for / })).toBeVisible();

    const pdfBytes = page.waitForResponse(
      (res) => /\/pdf(\/file)?(\?|$)/.test(res.url()) || /X-Amz-Signature/i.test(res.url()),
      { timeout: 30_000 },
    );
    // Keyboard activation: on a phone viewport the Next.js dev-tools badge floats over the button's centre.
    const download = page.getByRole("button", { name: "Download PDF" });
    await download.focus();
    await download.press("Enter");
    const res = await pdfBytes;
    expect(res.status()).toBeLessThan(400);
    const url = res.url();
    // The API hands back a presigned MinIO URL (or streams the file itself); fetch it and check the bytes.
    const body = url.includes("/api/me/paystubs/") && url.endsWith("/pdf")
      ? await (async () => {
          const link = (await res.json()) as { url?: string };
          expect(link.url, "presigned url in /pdf response").toBeTruthy();
          return (await page.request.get(link.url!)).body();
        })()
      : await res.body();
    expect(body.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  });

  test("Admin sees every run and the plain-language audit log with no PII", async ({ page }) => {
    await page.setViewportSize(VIEWPORTS.desktop);
    await signInAs(page, ADMIN_EMAIL, "/admin/history");

    // Payroll history tab
    await expect(page.getByRole("tab", { name: "Payroll history", selected: true })).toBeVisible();
    const table = page.getByRole("table", { name: "Payroll runs, newest pay date first" });
    await expect(table).toBeVisible();
    for (const header of ["Pay date", "Type", "Status", "Gross pay", "Net pay", "Company cost"]) {
      await expect(table.getByRole("columnheader", { name: header })).toBeVisible();
    }
    const finalRow = table.getByRole("row").filter({ hasText: "Final paycheck" });
    await expect(finalRow).toHaveCount(1);
    await expect(finalRow.getByText("Paid", { exact: true })).toBeVisible();
    await expect(finalRow).toContainText(/\$[\d,]+\.\d{2}/);
    await expect(finalRow.getByRole("link", { name: /open run/ })).toHaveAttribute("href", runUrl);
    await expect(table.getByRole("row").filter({ hasText: "Regular" }).first()).toBeVisible();
    expect(await table.getByRole("row").filter({ hasText: "Paid" }).count()).toBeGreaterThanOrEqual(2);

    // Audit log tab
    await page.getByRole("tab", { name: "Audit log" }).click();
    await expect(page).toHaveURL(/tab=audit/);
    const audit = page.getByRole("table", { name: "Audit log, newest first" });
    await expect(audit).toBeVisible();
    await expect(audit.getByRole("row").nth(1)).toBeVisible();
    await expect(audit.getByText(/\d{1,2}:\d{2} (AM|PM) PT/).first()).toBeVisible();
    await expect(audit.getByText("Isabel", { exact: false }).first()).toBeVisible();
    await expect(audit.getByText("Ana", { exact: false }).first()).toBeVisible();

    // Entity filter
    await page.getByLabel("Show changes to").selectOption({ label: "Payroll runs" });
    await expect(audit).toBeVisible();
    await expect(audit.getByRole("row").nth(1)).toBeVisible();
    await page.getByLabel("Show changes to").selectOption({ label: "Everything" });

    // Expand an entry that carries before/after data
    const toggle = audit.getByRole("button", { name: /^Show changes/ }).first();
    await expect(toggle).toBeVisible();
    await toggle.click();
    const detail = page.getByRole("table", { name: "What changed, before and after" }).first();
    await expect(detail).toBeVisible();
    await expect(detail.getByRole("columnheader", { name: "Field" })).toBeVisible();
    await expect(detail.getByRole("columnheader", { name: "Before" })).toBeVisible();
    await expect(detail.getByRole("columnheader", { name: "After" })).toBeVisible();

    // No SSNs anywhere on the page, even with every detail panel open.
    const buttons = audit.getByRole("button", { name: /^Show changes/ });
    for (let i = (await buttons.count()) - 1; i >= 0; i--) await buttons.nth(i).click();
    const text = await page.locator("main").innerText();
    expect(text).not.toMatch(SSN_PATTERN);
    expect(await page.locator("body").innerText()).not.toMatch(SSN_PATTERN);
  });

  test("Payroll Manager gets the audit log scoped to their own changes", async ({ page }) => {
    await page.setViewportSize(VIEWPORTS.desktop);
    await signInAs(page, PM_EMAIL, "/payroll");

    await expect(page.getByRole("link", { name: "Audit log" }).first()).toBeVisible();

    await page.goto("/admin/history?tab=audit");
    await expect(page).toHaveURL(/\/admin\/history\?tab=audit/);
    await expect(page.getByRole("tab", { name: "Audit log", selected: true })).toBeVisible();
    await expect(page.getByText(/changes you made/i).first()).toBeVisible();
    await expect(page.getByText("We couldn't load the audit log")).toHaveCount(0);
    await expect(page.getByRole("table", { name: "Audit log, newest first" })).toBeVisible();
    expect(await page.locator("body").innerText()).not.toMatch(SSN_PATTERN);
  });
});
