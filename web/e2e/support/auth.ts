import { expect, type Page } from "@playwright/test";

export interface DevLoginResponse {
  user_id: string;
  email: string;
  display_name: string | null;
  membership: {
    id: string;
    role: string;
    status: string;
    employee_id: string | null;
  } | null;
}

/**
 * Signs in quickly via the dev-login API using the page's cookie jar, then
 * optionally navigates to a route so React Query boots cleanly for the new user.
 */
export async function signInAs(
  page: Page,
  email: string,
  navigateTo?: string,
): Promise<DevLoginResponse> {
  const res = await page.request.post("/api/auth/dev/login", {
    data: { email },
  });
  expect(
    res.ok(),
    `dev/login failed for ${email}: ${res.status()} ${await res.text()}`,
  ).toBeTruthy();
  const me = (await res.json()) as DevLoginResponse;
  if (navigateTo) {
    await page.goto(navigateTo);
  }
  return me;
}

/**
 * Signs in through the actual `/dev` switcher UI so that the switcher screen
 * and post-login role routing are exercised end-to-end.
 */
export async function signInViaDevPage(
  page: Page,
  email: string,
): Promise<void> {
  await page.goto("/dev");
  const row = page.locator("li", { hasText: email }).first();
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/dev$/);
}

/**
 * Clears the current session cookie via `/api/auth/logout`.
 */
export async function signOut(page: Page): Promise<void> {
  const res = await page.request.post("/api/auth/logout");
  expect(res.ok()).toBeTruthy();
}
