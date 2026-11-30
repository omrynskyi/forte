import { test as base, expect } from "@playwright/test";

import { resetScene, type SeedScene } from "./db";

export const VIEWPORTS = {
  desktop: { width: 1440, height: 900 },
  phone: { width: 390, height: 844 },
} as const;

export interface ForteFixtures {
  resetScene: (scene?: SeedScene) => void;
  /**
   * Fails the test if any uncaught runtime pageerror occurs.
   * Enabled automatically for every test using this fixture.
   */
  _failOnPageError: void;
}

export const test = base.extend<ForteFixtures>({
  resetScene: async ({}, use) => {
    await use((scene: SeedScene = "demo") => resetScene(scene));
  },
  _failOnPageError: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on("pageerror", (err) => {
        errors.push(err.stack ?? err.message);
      });
      await use();
      expect(
        errors,
        `Uncaught browser pageerror(s):\n${errors.join("\n\n")}`,
      ).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
