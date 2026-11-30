/** Work-period browsing is a read-only action available to staff, with a quiet custom popover. */
import { expect, test, VIEWPORTS } from "./support/fixtures";
import { signInAs } from "./support/auth";

for (const email of ["isabel@larkspur.example", "ana@larkspur.example"]) {
  test(`${email}: browse a paid period and dismiss the custom picker`, async ({ page, resetScene }) => {
    resetScene("demo");
    await page.setViewportSize(VIEWPORTS.desktop);
    await signInAs(page, email, "/payroll");
    const trigger = page.getByRole("button", { name: "Choose work period" });
    await trigger.click();
    const menu = page.locator("#work-period-options");
    await expect(menu).toBeVisible();
    const triggerBox = await trigger.boundingBox();
    const menuBox = await menu.boundingBox();
    expect(Math.abs(menuBox!.y - (triggerBox!.y + triggerBox!.height))).toBeLessThan(10);
    await expect(menu.getByRole("button", { name: /Viewing/ })).toBeVisible();
    const paid = menu.getByRole("button", { name: /Paid/ }).first();
    await expect(paid).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).not.toBeVisible();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await paid.click();
    await expect(menu).not.toBeVisible();
    await expect(page.getByRole("heading", { name: "Payroll for this work period" })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: "Regular" })).toContainText("Paid");
    await page.getByRole("button", { name: /^Open .* payroll$/ }).click();
    await expect(page).toHaveURL(/\/payroll\/runs\//);
    await expect(page.getByRole("button", { name: "Submit for approval" })).toHaveCount(0);
    await page.getByRole("button", { name: "Choose work period" }).click();
    await expect(menu.getByRole("button", { name: /Viewing/ })).toBeVisible();
    await page.keyboard.press("End");
    await expect(menu.getByRole("button").last()).toBeFocused();
    await page.keyboard.press("Escape");
  });
}
