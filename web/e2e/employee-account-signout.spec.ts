/** D-11: employee logout revokes the session, handles failures, and drops the previous user's cache. */
import { signInAs } from "./support/auth";
import { resetScene } from "./support/db";
import { expect, test, VIEWPORTS } from "./support/fixtures";

test.beforeAll(() => resetScene("demo"));

test("employee signs out from Account and the revoked session cannot be reused", async ({ page, playwright }) => {
  await page.setViewportSize(VIEWPORTS.phone);
  await signInAs(page, "devon@larkspur.example", "/me");
  await page.getByRole("link", { name: "Open your account" }).click();
  await expect(page.getByRole("heading", { name: "Account", exact: true })).toBeVisible();

  const oldCookie = (await page.context().cookies()).find((cookie) => cookie.name === "forte_session");
  expect(oldCookie).toBeDefined();
  const signOut = page.getByRole("button", { name: "Sign out", exact: true });
  await signOut.scrollIntoViewIfNeeded();
  const target = await signOut.boundingBox();
  expect(target!.height).toBeGreaterThanOrEqual(44);
  await signOut.click();
  await expect(page).toHaveURL(/\/login$/);
  expect((await page.request.get("/api/auth/me")).status()).toBe(401);

  // Even replaying the old cookie must not restore the revoked server-side session.
  const replay = await playwright.request.newContext({
    baseURL: new URL(page.url()).origin,
    extraHTTPHeaders: { Cookie: `${oldCookie!.name}=${oldCookie!.value}` },
  });
  try {
    expect((await replay.get("/api/auth/me")).status()).toBe(401);
  } finally {
    await replay.dispose();
  }

  await page.goBack();
  await expect(page).toHaveURL(/\/login(?:\?|$)/);
  await expect(page.getByRole("heading", { name: "Account", exact: true })).toHaveCount(0);

  await signInAs(page, "priya@larkspur.example", "/me/account");
  await expect(page.getByText("Priya Raman", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Devon Park", { exact: true })).toHaveCount(0);
  await expect(page.getByText("devon@larkspur.example", { exact: true })).toHaveCount(0);
});

test("failed logout keeps the account usable and can be retried with pending feedback", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signInAs(page, "devon@larkspur.example", "/me/account");
  await page.route("**/api/auth/logout", (route) => route.fulfill({
    status: 503,
    contentType: "application/json",
    body: JSON.stringify({ detail: { message: "Temporarily unavailable" } }),
  }));

  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByText("Couldn't sign out", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/me\/account$/);
  expect((await page.request.get("/api/auth/me")).status()).toBe(200);

  await page.unroute("**/api/auth/logout");
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/auth/logout", async (route) => {
    await held;
    await route.continue();
  });
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  try {
    const pending = page.getByRole("button", { name: "Signing out…" });
    await expect(pending).toBeDisabled();
    await expect(pending).toHaveAttribute("aria-busy", "true");
  } finally {
    release();
  }
  await expect(page).toHaveURL(/\/login$/);
});
