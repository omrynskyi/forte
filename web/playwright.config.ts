import { defineConfig, devices } from "@playwright/test";

import { BOOTSTRAP_SCRIPT } from "./e2e/support/db";
import {
  API_DIR,
  E2E_API_PORT,
  E2E_API_URL,
  E2E_WEB_PORT,
  E2E_WEB_URL,
  WEB_DIR,
  buildApiEnv,
  buildWebEnv,
} from "./e2e/support/env";

const reuseExistingServer = Boolean(process.env.E2E_REUSE_SERVERS);

export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.spec.ts",
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: {
    timeout: 15_000,
  },
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: E2E_WEB_URL,
    colorScheme: "light",
    viewport: { width: 1440, height: 900 },
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    acceptDownloads: true,
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: [
    {
      command: `uv run python "${BOOTSTRAP_SCRIPT}" && uv run alembic upgrade head && uv run uvicorn app.main:app --host 127.0.0.1 --port ${E2E_API_PORT}`,
      cwd: API_DIR,
      env: buildApiEnv(),
      url: `${E2E_API_URL}/api/health`,
      reuseExistingServer,
      timeout: 60_000,
      stdout: "pipe",
      stderr: "pipe",
    },
    {
      command: `npx next dev --port ${E2E_WEB_PORT}`,
      cwd: WEB_DIR,
      env: buildWebEnv(),
      url: `${E2E_WEB_URL}/login`,
      reuseExistingServer,
      timeout: 90_000,
      stdout: "pipe",
      stderr: "pipe",
    },
  ],
});
