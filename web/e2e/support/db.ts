import { execFileSync } from "node:child_process";
import path from "node:path";

import { API_DIR, WEB_DIR, buildApiEnv } from "./env";

export type SeedScene = "empty" | "demo" | "demo_paid";

export const BOOTSTRAP_SCRIPT = path.join(
  WEB_DIR,
  "e2e/support/bootstrap.py",
);

function runUv(args: string[]): string {
  return execFileSync("uv", ["run", ...args], {
    cwd: API_DIR,
    env: buildApiEnv() as NodeJS.ProcessEnv,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/**
 * Ensures the isolated E2E Postgres database exists, has all Alembic migrations
 * applied, and has its dedicated versioned MinIO S3 bucket ready.
 */
export function ensureE2EInfra(): void {
  runUv(["python", BOOTSTRAP_SCRIPT]);
  runUv(["alembic", "upgrade", "head"]);
}

/**
 * Wipes the isolated E2E database + its own paystub PDFs and seeds the chosen scene.
 * Safe to call in test.beforeEach / test.beforeAll; never touches dev `forte`.
 */
export function resetScene(scene: SeedScene = "demo"): void {
  runUv(["python", "-m", "app.seed", scene]);
}
