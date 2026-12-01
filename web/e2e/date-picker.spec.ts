import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 375, height: 667 }, timezoneId: "America/Los_Angeles" });

test("pick a birthday by year, edit by keyboard, and clear the shared date field", async ({ page }) => {
  await page.goto("/dev/ui");
  const field = page.getByLabel("Start date", { exact: true });
  const trigger = page.getByRole("button", { name: "Open calendar" });
  await trigger.click();
  const calendar = page.getByRole("dialog", { name: "Start date" });
  await expect(calendar).toBeInViewport({ ratio: 1 });
  await calendar.getByRole("combobox", { name: /year/i }).selectOption("1992");
  await calendar.getByRole("combobox", { name: /month/i }).selectOption({ label: "February" });
  await calendar.getByRole("button", { name: /February 29th, 1992/ }).click();
  await expect(field).toHaveValue("1992-02-29");
  await expect(trigger).toBeFocused();
  await trigger.press("Enter");
  await expect(calendar.getByRole("button", { name: /February 29th, 1992/ })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await expect(field).toHaveValue("1992-02-28");
  await trigger.press("Enter");
  await page.keyboard.press("Escape");
  await expect(calendar).toBeHidden();
  await expect(trigger).toBeFocused();
  await field.fill("2000-11-15");
  await expect(field).toHaveValue("2000-11-15");
  await field.fill("");
  await expect(field).toHaveValue("");
});
