import { expect, test, VIEWPORTS } from "./support/fixtures";
import { signInViaDevPage } from "./support/auth";
import { extractMagicLink, waitForEmail } from "./support/mailpit";

/**
 * Journey 1: magic-link auth, company setup wizard, team and roles, role guards.
 * Fake data only (NFR-9). Each test seeds its own scene, so order does not matter.
 */

/** A weekday about a month out, as YYYY-MM-DD (the API needs enough lead time and a weekday). */
function firstPayDate(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 28);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

test.describe("Journey 1: auth, company setup, team and roles", () => {
  test.use({ viewport: VIEWPORTS.desktop });

  test("magic link is single use and a new Admin completes Company Setup for Sunrise Café", async ({
    page,
    browser,
    resetScene,
  }) => {
    resetScene("demo");

    const email = `e2e-owner-${Date.now()}@sunrise.example`;

    // Request the sign-in link.
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "Sign in to Forté" })).toBeVisible();
    const sinceMs = Date.now();
    await page.getByLabel("Work email").fill(email);
    await page.getByRole("button", { name: "Email me a sign-in link" }).click();
    await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
    await expect(page.getByText(email)).toBeVisible();

    const message = await waitForEmail({ to: email, sinceMs });
    const link = extractMagicLink(message);

    // First visit signs in and sends a brand-new user (no company yet) into the wizard.
    await page.goto(link);
    await expect(page).toHaveURL(/\/setup$/);
    await expect(page.getByRole("heading", { name: "Set up your company" })).toBeVisible();

    // Same link in a fresh browser context: the token has been used.
    const other = await browser.newContext();
    try {
      const otherPage = await other.newPage();
      await otherPage.goto(link);
      await expect(otherPage.getByRole("heading", { name: "That link was already used." })).toBeVisible();
      await expect(otherPage.getByText("Sign-in links work once.")).toBeVisible();
      await expect(otherPage.getByRole("button", { name: "Send a new link" })).toBeVisible();
      await expect(otherPage).toHaveURL(/\/auth\/verify/);
    } finally {
      await other.close();
    }

    // Step 1: company. Validation first, then valid details.
    const company = page.getByRole("region", { name: "Your company" });
    await expect(page.getByRole("navigation", { name: "Setup progress" }).locator('[aria-current="step"]')).toContainText("Your company");
    await company.getByRole("button", { name: "Save and continue" }).click();
    await expect(company.getByText("Enter your company's legal name.")).toBeVisible();
    await expect(company.getByText("Enter your EIN, like 84-1234567.")).toBeVisible();

    await company.getByLabel("Legal name").fill("Sunrise Café");
    await company.getByLabel("EIN").fill("841234567");
    await expect(company.getByLabel("EIN")).toHaveValue("84-1234567");
    await company.getByLabel("Street address").fill("100 Market Street");
    await company.getByLabel("City").fill("San Jose");
    await company.getByLabel("ZIP code").fill("95112");
    await company.getByRole("button", { name: "Save and continue" }).click();

    await expect(page.getByRole("heading", { name: "Set up Sunrise Café" })).toBeVisible();

    // Step 2: funding account. The mock bank rejects numbers ending in 0000.
    const funding = page.getByRole("region", { name: "Funding bank account" });
    await expect(page.getByRole("navigation", { name: "Setup progress" })).toContainText("1 of 4 done");
    await funding.getByLabel("Routing number").fill("110000000");
    await funding.getByLabel("Account number").fill("12340000");
    await funding.getByRole("button", { name: "Verify and continue" }).click();
    await expect(funding.getByText("The bank couldn't verify this account")).toBeVisible();
    await expect(funding.getByText(/The bank couldn't confirm this account\./)).toBeVisible();

    await funding.getByLabel("Account number").fill("987654321");
    await funding.getByRole("button", { name: "Verify and continue" }).click();

    // Step 3: biweekly pay schedule.
    const schedule = page.getByRole("region", { name: "Pay schedule" });
    await expect(schedule.getByRole("radio", { name: /Every two weeks/ })).toBeChecked();
    await schedule.getByLabel("First pay date").fill(firstPayDate());
    await schedule.getByRole("button", { name: "Save and continue" }).click();
    await expect(schedule.getByText("Your first pay period")).toBeVisible();
    await schedule.getByRole("button", { name: "Continue" }).click();

    // Step 4: inviting a Payroll Manager is optional; skip it.
    const invite = page.getByRole("region", { name: "Invite a Payroll Manager" });
    // Only staff are listed in this step, never employees (S3).
    await expect(invite.getByRole("list", { name: "People on your team" })).not.toContainText("Devon Park");
    await invite.getByRole("button", { name: "Skip and finish" }).click();

    // Home shows the new company.
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByText("Sunrise Café").first()).toBeVisible();
  });

  test("Admin manages the team: invite, promote, demote, cancel invite, sole-Admin guard", async ({
    page,
    resetScene,
  }) => {
    resetScene("demo");
    await signInViaDevPage(page, "isabel@larkspur.example");
    await page.goto("/admin/team");
    await expect(page.getByRole("heading", { level: 1, name: "Team" })).toBeVisible();

    const table = page.getByRole("table", { name: /Everyone on your team/ });
    // Admins have no employee record; the API names Isabel from her email (G11). Match her row by email.
    const isabel = table.getByRole("row", { name: /isabel@larkspur\.example/ });
    const ana = table.getByRole("row", { name: /Ana Lindqvist/ });

    // Seeded members with role and status.
    await expect(isabel).toBeVisible();
    await expect(isabel).toContainText("isabel@larkspur.example");
    await expect(isabel).toContainText("Isabel");
    await expect(isabel).not.toContainText("No name yet");
    await expect(isabel).toContainText("Admin");
    await expect(isabel).toContainText("Active");
    await expect(ana).toBeVisible();
    await expect(ana).toContainText("ana@larkspur.example");
    await expect(ana).toContainText("Payroll Manager");
    await expect(ana).toContainText("Active");

    // Sole-Admin guard: no actions on Isabel's own row, and the hint explains why.
    await expect(isabel).toContainText("(you)");
    await expect(isabel.getByRole("button")).toHaveCount(0);
    await expect(page.getByText(/You're the only Admin/)).toBeVisible();

    // Invite a new Payroll Manager.
    const inviteEmail = `e2e-pm-${Date.now()}@larkspur.example`;
    const sinceMs = Date.now();
    await page.getByLabel("Email").fill(inviteEmail);
    await expect(page.getByLabel("Role")).toHaveValue("payroll_manager");
    await page.getByRole("button", { name: "Send invite" }).click();
    await expect(page.getByText(`Invite sent to ${inviteEmail}.`)).toBeVisible();

    const mail = await waitForEmail({ to: inviteEmail, sinceMs });
    expect(extractMagicLink(mail)).toContain("/auth/verify?token=");

    const invited = table.getByRole("row", { name: new RegExp(inviteEmail) });
    await expect(invited).toBeVisible();
    await expect(invited).toContainText("Payroll Manager");
    await expect(invited).toContainText("Invited");

    // Promote Ana (Payroll Manager -> Admin) with a confirm dialog.
    await page.getByRole("button", { name: "Make Ana Lindqvist an Admin" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Make Ana Lindqvist an Admin?" })).toBeVisible();
    await dialog.getByRole("button", { name: "Make Admin" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("Ana Lindqvist is now an Admin.")).toBeVisible();
    await expect(ana.getByRole("cell").nth(1)).toHaveText("Admin");

    // With a second Admin, Isabel is no longer the only one.
    await expect(page.getByText(/You're the only Admin/)).toBeHidden();

    // Demote her back (Admin -> Payroll Manager).
    await page.getByRole("button", { name: "Make Ana Lindqvist a Payroll Manager" }).click();
    await expect(dialog.getByRole("heading", { name: "Make Ana Lindqvist a Payroll Manager?" })).toBeVisible();
    await dialog.getByRole("button", { name: "Make Payroll Manager" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("Ana Lindqvist is now a Payroll Manager.")).toBeVisible();
    await expect(ana.getByRole("cell").nth(1)).toHaveText("Payroll Manager");
    await expect(page.getByText(/You're the only Admin/)).toBeVisible();

    // Cancel the pending invite.
    await page.getByRole("button", { name: `Cancel invite for ${inviteEmail}` }).click();
    await expect(dialog.getByRole("heading", { name: /invite\?$/ })).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel invite" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(`The invite for ${inviteEmail} was cancelled.`)).toBeVisible();
    await expect(table.getByRole("row", { name: new RegExp(inviteEmail) })).toHaveCount(0);
  });

  test("role guards: signed-out, Payroll Manager and Employee are redirected; sign out clears the session", async ({
    page,
    resetScene,
  }) => {
    resetScene("demo");

    // Signed out.
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/login/);

    // Payroll Manager: /admin and /admin/team are Admin-only, so she lands on her home (/payroll).
    await signInViaDevPage(page, "ana@larkspur.example");
    await expect(page).toHaveURL(/\/payroll/);
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/payroll/);
    await page.goto("/admin/team");
    await expect(page).toHaveURL(/\/payroll/);
    await expect(page.getByRole("heading", { level: 1, name: "Team" })).toHaveCount(0);

    // Employee: staff pages send her to /me.
    await page.request.post("/api/auth/logout");
    await signInViaDevPage(page, "marisol@larkspur.example");
    await expect(page).toHaveURL(/\/me/);
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/me/);
    await page.goto("/payroll");
    await expect(page).toHaveURL(/\/me/);

    // Sign out from the staff shell clears the session.
    await page.request.post("/api/auth/logout");
    await signInViaDevPage(page, "isabel@larkspur.example");
    await page.goto("/admin");
    // Sign out lives in the account menu (G15).
    await page.locator("summary", { hasText: "Account menu" }).click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login/);
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/login/);
    const me = await page.request.get("/api/auth/me");
    expect(me.status()).toBe(401);
  });
});
