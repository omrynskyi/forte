/** D-12: company signup has a distinct email step and reaches the wizard through a real magic link. */
import { resetScene } from "./support/db";
import { expect, test, VIEWPORTS } from "./support/fixtures";
import { extractMagicLink, waitForEmail } from "./support/mailpit";

test.beforeAll(() => resetScene("demo"));

test("company setup is distinct from sign-in, including a direct protected setup visit", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Sign in to Forté" })).toBeVisible();
  await page.getByRole("link", { name: "Set up your company" }).click();
  await expect(page.getByRole("heading", { name: "Set up your company" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Email me a setup link" })).toBeDisabled();
  await expect(page.getByLabel("Work email")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  await page.getByRole("link", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sign in to Forté" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Email me a sign-in link" })).toBeVisible();

  // A direct unauthenticated visit also explains the email step instead of looping silently.
  await page.goto("/setup");
  await expect(page).toHaveURL(/\/login\?next=%2Fsetup$/);
  await expect(page.getByRole("heading", { name: "Set up your company" })).toBeVisible();

  await page.goto("/login?next=%2Fme%2Fhours");
  await expect(page.getByRole("heading", { name: "Sign in to Forté" })).toBeVisible();
});

test("new owner changes email, resends the setup link, and opens the company wizard", async ({ page }) => {
  await page.setViewportSize(VIEWPORTS.desktop);
  const stamp = Date.now();
  const firstEmail = `e2e-setup-first-${stamp}@sunrise.example`;
  const ownerEmail = `e2e-setup-owner-${stamp}@sunrise.example`;
  await page.goto("/login");
  await page.getByRole("link", { name: "Set up your company" }).click();
  await page.getByLabel("Work email").fill(firstEmail);
  await page.getByRole("button", { name: "Email me a setup link" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();

  await page.getByRole("button", { name: "Use a different email" }).click();
  await expect(page.getByRole("heading", { name: "Set up your company" })).toBeVisible();
  const sinceMs = Date.now();
  await page.getByLabel("Work email").fill(ownerEmail);
  await page.getByRole("button", { name: "Email me a setup link" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  await page.getByRole("button", { name: "Send it again" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Another link requested." })).toBeVisible();

  const message = await waitForEmail({ to: ownerEmail, sinceMs });
  await page.goto(extractMagicLink(message));
  await expect(page).toHaveURL(/\/setup$/);
  await expect(page.getByRole("heading", { name: "Set up your company" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Your company" }).getByLabel("Legal name")).toBeVisible();
  const me = await page.request.get("/api/auth/me");
  expect((await me.json()).email).toBe(ownerEmail);
});
