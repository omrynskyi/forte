import type { Locator, Page } from "@playwright/test";

import { expect, test, VIEWPORTS } from "./support/fixtures";
import { signInAs } from "./support/auth";
import { resetScene as seedScene } from "./support/db";
import { extractMagicLink, waitForEmail } from "./support/mailpit";

/**
 * Journey 2: Employees roster + record + reveal, phone onboarding + account page,
 * phone log hours, and PM timesheet review (reject with a note, approve).
 * Fake data only (NFR-9).
 */

const ADMIN = "isabel@larkspur.example";
const PM = "ana@larkspur.example";
const ROSA = "rosa@larkspur.example";

/**
 * Activates a button with the keyboard. On the phone viewport the Next.js dev-tools badge
 * ("N 1 Insight") floats over the bottom-left corner and can sit on top of the sticky
 * footer buttons, so a pointer click is flaky. Focus + Enter is what a keyboard user does
 * and does not depend on the overlay.
 */
async function activate(page: Page, button: Locator): Promise<void> {
  await button.focus();
  await page.keyboard.press("Enter");
}

test.describe("Employees roster, add employee and record (Desktop)", () => {
  test("Admin sees the roster, adds an hourly employee, and opens a record with a working Show control", async ({
    page,
    resetScene,
  }) => {
    resetScene("demo");
    await page.setViewportSize(VIEWPORTS.desktop);
    await signInAs(page, ADMIN, "/employees");

    await expect(page.getByRole("heading", { level: 1, name: "Employees" })).toBeVisible();

    // Seeded roster.
    const roster = page.getByRole("table", { name: "Employees" });
    for (const name of [
      "Devon Park",
      "Tomas Weber",
      "Marisol Vega",
      "Rosa Delgado",
      "Priya Raman",
      "Jun Okafor",
      "Sam Whitfield",
    ]) {
      await expect(roster.getByRole("link", { name })).toBeVisible();
    }
    await expect(roster.getByRole("row", { name: /Devon Park/ })).toContainText("$24.50 an hour");
    await expect(roster.getByRole("row", { name: /Devon Park/ })).toContainText("Ready");
    await expect(roster.getByRole("row", { name: /Rosa Delgado/ })).toContainText("Needs setup");
    await expect(roster.getByRole("row", { name: /Rosa Delgado/ })).toContainText("Direct deposit");

    // Search narrows the list.
    await page.getByLabel("Search employees").fill("weber");
    await expect(page.getByRole("status").filter({ hasText: "1 person shown" })).toBeAttached();
    await expect(roster.getByRole("link", { name: "Tomas Weber" })).toBeVisible();
    await expect(roster.getByRole("link", { name: "Devon Park" })).toHaveCount(0);
    await page.getByLabel("Search employees").fill("");

    // Add a new fake hourly employee. The form opens from the header (E5). Validation first.
    await page.getByRole("button", { name: "Add employee" }).click();
    const addSection = page.getByRole("region", { name: "Add an employee" });
    await addSection.getByRole("button", { name: "Send invite" }).click();
    await expect(addSection.getByText("Enter a first name.")).toBeVisible();
    await expect(addSection.getByText("Enter a work email.")).toBeVisible();
    await expect(addSection.getByText("Enter an hourly rate.")).toBeVisible();

    const email = `e2e-baker-${Date.now()}@larkspur.example`;
    const startedAt = Date.now();
    await addSection.getByLabel("First name").fill("Casey");
    await addSection.getByLabel("Last name").fill("Baker");
    await addSection.getByLabel("Work email").fill(email);
    await addSection.getByLabel("Job title").fill("Pastry assistant");
    await addSection.getByLabel("Hourly rate").fill("21.75");
    await addSection.getByRole("button", { name: "Send invite" }).click();

    await expect(page.getByText(`Invite sent to ${email}`)).toBeVisible();

    const invite = await waitForEmail({ to: email, sinceMs: startedAt });
    expect(extractMagicLink(invite)).toContain("/auth/verify?token=");

    const newRow = roster.getByRole("row", { name: /Casey Baker/ });
    await expect(newRow).toBeVisible();
    await expect(newRow).toContainText("$21.75 an hour");
    await expect(newRow).toContainText("Needs setup");

    // Open an onboarded employee's record.
    await roster.getByRole("link", { name: "Devon Park" }).click();
    await expect(page).toHaveURL(/\/employees\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { level: 1, name: "Devon Park" })).toBeVisible();
    await expect(page.getByText(/\$24\.50 an hour/).first()).toBeVisible();

    const personal = page.getByRole("region", { name: "Personal" });
    const deposit = page.getByRole("region", { name: "Direct deposit" });
    await expect(personal.getByText("devon@larkspur.example")).toBeVisible();
    await expect(page.getByRole("region", { name: "Tax withholding" }).getByText("Federal: single. California: single.")).toBeVisible();

    // Sensitive fields are masked until the audited reveal.
    await expect(personal.getByText("•••-••-0004")).toBeVisible();
    await expect(deposit.getByText("Checking ending 3347")).toBeVisible();
    await expect(page.getByText("900000004")).toHaveCount(0);
    await expect(page.getByText("000123453347")).toHaveCount(0);

    await personal.getByRole("button", { name: "Show the full social security number" }).click();
    await expect(personal.getByText("900000004")).toBeVisible();
    await expect(personal.getByText("This view was logged.").first()).toBeVisible();
    await personal.getByRole("button", { name: "Hide the social security number" }).click();
    await expect(page.getByText("900000004")).toHaveCount(0);
    await expect(personal.getByText("•••-••-0004")).toBeVisible();

    await deposit.getByRole("button", { name: "Show the full bank account number" }).click();
    await expect(deposit.getByText("000123453347")).toBeVisible();
    await deposit.getByRole("button", { name: "Hide the bank account number" }).click();
    await expect(page.getByText("000123453347")).toHaveCount(0);

    // Pay history shows the seeded pay rate.
    const payHistory = page.getByRole("table", { name: "Pay history, newest first" });
    await expect(payHistory).toBeVisible();
    await expect(payHistory.getByRole("row").nth(1)).toContainText("$24.50 an hour");
  });
});

test.describe.serial("Rosa onboarding, logging hours, and PM timesheet review", () => {
  test.beforeAll(() => {
    seedScene("demo");
  });

  test("Phone: Rosa completes the 3-step onboarding and edits her account", async ({ page }) => {
    await page.setViewportSize(VIEWPORTS.phone);
    await signInAs(page, ROSA, "/me");

    // An unfinished employee is sent into onboarding step 1.
    await expect(page).toHaveURL(/\/me\/onboarding\/address$/);
    await expect(page.getByRole("heading", { level: 1, name: "Hi Rosa. Let's get you set up." })).toBeVisible();
    await expect(page.getByText("Step 1 of 3")).toBeAttached();

    // Step 1: empty submit shows inline validation.
    await activate(page, page.getByRole("button", { name: "Continue" }));
    await expect(page.getByText("Enter your date of birth.")).toBeVisible();
    await expect(page.getByText("Enter all nine digits of your SSN.")).toBeVisible();
    await expect(page.getByText("Enter your street address.")).toBeVisible();
    await expect(page.getByText("Enter your city.")).toBeVisible();
    await expect(page.getByText("Enter a 5-digit ZIP code.")).toBeVisible();
    await expect(page).toHaveURL(/\/me\/onboarding\/address$/);

    await page.getByLabel("Date of birth").fill("1992-04-17");
    await page.getByLabel("Social Security number").fill("900-12-3456");
    await page.getByLabel("Home address").fill("742 Evergreen Terrace");
    await page.getByLabel("City").fill("San Jose");
    await page.getByLabel("ZIP").fill("95112");
    await activate(page, page.getByRole("button", { name: "Continue" }));

    // Step 2: taxes.
    await expect(page).toHaveURL(/\/me\/onboarding\/taxes$/);
    await expect(page.getByText("Step 2 of 3")).toBeAttached();
    await expect(page.getByRole("heading", { level: 1, name: "How much tax to take out." })).toBeVisible();
    await page.getByRole("radio", { name: "Single or married filing separately" }).check();
    await page.getByLabel("Allowances").fill("1");
    await activate(page, page.getByRole("button", { name: "Continue" }));

    // Step 3: a failing account first, then a valid one.
    await expect(page).toHaveURL(/\/me\/onboarding\/deposit$/);
    await expect(page.getByText("Step 3 of 3")).toBeAttached();
    await expect(page.getByRole("heading", { level: 1, name: "Where should we send your pay?" })).toBeVisible();

    await activate(page, page.getByRole("button", { name: "Finish setup" }));
    await expect(page.getByText("A routing number is exactly 9 digits.")).toBeVisible();
    await expect(page.getByText("An account number is 4 to 17 digits.")).toBeVisible();

    await page.getByLabel("Routing number").fill("110000000");
    await page.getByLabel("Account number").fill("123450000");
    await activate(page, page.getByRole("button", { name: "Finish setup" }));
    await expect(page.getByText("The bank couldn't confirm this account.")).toBeVisible();
    await expect(page).toHaveURL(/\/me\/onboarding\/deposit$/);

    await page.getByLabel("Account number").fill("555123456");
    await activate(page, page.getByRole("button", { name: "Finish setup" }));

    // Done: lands on employee home and is not bounced back into onboarding.
    await expect(page).toHaveURL(/\/me$/);
    await page.goto("/me");
    await expect(page).toHaveURL(/\/me$/);
    await expect(page).not.toHaveURL(/onboarding/);

    // Account page shows masked summaries.
    await page.goto("/me/account");
    await expect(page.getByRole("heading", { level: 1, name: "Account" })).toBeVisible();
    await expect(page.getByText("Checking ending 3456")).toBeVisible();
    await expect(page.getByText("•••-••-3456")).toBeVisible();
    await expect(page.getByText("742 Evergreen Terrace, San Jose, CA 95112")).toBeVisible();
    await expect(page.getByText("Single, 1 California allowance")).toBeVisible();
    await expect(page.getByText("900-12-3456")).toHaveCount(0);

    // Edit bank details: switch to a savings account.
    await activate(page, page.getByRole("button", { name: "Change bank details" }));
    await expect(page.getByRole("heading", { name: "Change bank details" })).toBeVisible();
    await page.getByLabel("Routing number").fill("110000000");
    await page.getByLabel("Account number").fill("777654321");
    await page.getByRole("radio", { name: "Savings" }).check();
    await activate(page, page.getByRole("button", { name: "Save", exact: true }));

    await expect(page.getByText("Bank details saved.")).toBeVisible();
    await expect(page.getByText("Savings ending 4321")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Change bank details" })).toHaveCount(0);

    // Edit tax withholding: change allowances.
    await activate(page, page.getByRole("button", { name: "Change tax withholding" }));
    await page.getByLabel("Allowances").fill("2");
    await activate(page, page.getByRole("button", { name: "Save", exact: true }));
    await expect(page.getByText("Tax withholding saved.")).toBeVisible();
    await expect(page.getByText(/2 California allowances/)).toBeVisible();
  });

  test("Phone: Rosa logs hours on three days and they persist after reload", async ({ page }) => {
    await page.setViewportSize(VIEWPORTS.phone);
    await signInAs(page, ROSA, "/me/hours");

    await expect(page.getByRole("heading", { level: 1, name: "Hours" })).toBeVisible();
    const total = page.getByText(/^[\d.]+ hours$/);
    await expect(total).toHaveText("0.0 hours");

    const days = page.getByRole("region", { name: "Hours by day" }).getByRole("textbox");
    await expect.poll(() => days.count()).toBeGreaterThanOrEqual(3);

    // Invalid input is flagged in plain words and blocks saving.
    await days.nth(0).fill("7:");
    await expect(days.nth(0)).not.toHaveAttribute("aria-invalid", "true");
    await days.nth(0).fill("abc");
    await days.nth(0).blur();
    await expect(page.getByText(/Enter hours like 7.5 or 7:30, up to 24 hours/).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Save hours" })).toBeDisabled();

    await days.nth(0).fill("8");
    await days.nth(1).fill("7.5");
    await days.nth(2).fill("6:30");
    await expect(total).toHaveText("22.0 hours");

    await activate(page, page.getByRole("button", { name: "Save hours" }));
    await expect(page.getByText("Saved. Your manager will review these hours.")).toBeVisible();

    await page.reload();
    const reloaded = page.getByRole("region", { name: "Hours by day" }).getByRole("textbox");
    await expect(reloaded.nth(0)).toHaveValue("8.0");
    await expect(reloaded.nth(1)).toHaveValue("7.5");
    await expect(reloaded.nth(2)).toHaveValue("6.5");
    await expect(page.getByText(/^[\d.]+ hours$/)).toHaveText("22.0 hours");
  });

  test("Desktop: PM sends Tomas's hours back with a note, then approves Rosa's", async ({ page }) => {
    await page.setViewportSize(VIEWPORTS.desktop);
    await signInAs(page, PM, "/timesheets");

    await expect(page.getByRole("heading", { level: 1, name: /^Hours for / })).toBeVisible();
    const table = page.getByRole("table", { name: "Hours for each hourly employee in this pay period" });
    await expect(table).toBeVisible();

    const tomas = table.getByRole("row", { name: /Tomas Weber/ });
    const rosa = table.getByRole("row", { name: /Rosa Delgado/ });
    await expect(table.getByRole("row", { name: /Devon Park/ })).toBeVisible();
    await expect(table.getByRole("row", { name: /Jun Okafor/ })).toBeVisible();
    await expect(tomas).toContainText("Needs approval");
    await expect(tomas).toContainText("72.0");
    await expect(rosa).toContainText("Needs approval");
    await expect(rosa).toContainText("22.0");

    // Send Tomas's hours back: an empty note is refused inline.
    await page.getByRole("button", { name: "Send back Tomas's hours" }).click();
    const dialog = page.getByRole("dialog", { name: "Send Tomas's hours back?" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Send back", exact: true }).click();
    await expect(dialog.getByText("Tell them what to fix. They'll see this note.")).toBeVisible();
    await expect(dialog).toBeVisible();
    await expect(tomas).toContainText("Needs approval");

    await dialog.getByLabel("What needs fixing?").fill("Please double-check Tuesday shift");
    await dialog.getByRole("button", { name: "Send back", exact: true }).click();
    await expect(dialog).toBeHidden();

    await expect(tomas).toContainText("Sent back");
    await expect(page.getByText("Please double-check Tuesday shift")).toBeVisible();

    // Approve Rosa.
    await page.getByRole("button", { name: "Approve Rosa's hours" }).click();
    await expect(rosa).toContainText("Approved");
    await expect(rosa.getByRole("button", { name: /Approve/ })).toHaveCount(0);

    // Persisted after reload.
    await page.reload();
    await expect(table.getByRole("row", { name: /Tomas Weber/ })).toContainText("Sent back");
    await expect(table.getByRole("row", { name: /Rosa Delgado/ })).toContainText("Approved");
  });
});
