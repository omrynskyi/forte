import path from "node:path";

/**
 * Centralized environment configuration for Playwright E2E runs.
 *
 * Every port, database name, S3 bucket, and Next.js distDir can be overridden via
 * E2E_* env vars so multiple isolated runs can execute concurrently without touching
 * the local dev `forte` database or `forte-paystubs` MinIO bucket.
 */

export const REPO_ROOT = path.resolve(__dirname, "../../..");
export const API_DIR = path.join(REPO_ROOT, "api");
export const WEB_DIR = path.join(REPO_ROOT, "web");

export const E2E_API_PORT = Number(process.env.E2E_API_PORT ?? "8190");
export const E2E_WEB_PORT = Number(process.env.E2E_WEB_PORT ?? "3190");
export const E2E_DB_NAME = process.env.E2E_DB_NAME ?? "forte_e2e";
export const E2E_S3_BUCKET =
  process.env.E2E_S3_BUCKET ??
  `forte-paystubs-${E2E_DB_NAME.replaceAll("_", "-")}`;

export const E2E_API_URL = `http://127.0.0.1:${E2E_API_PORT}`;
export const E2E_WEB_URL = `http://localhost:${E2E_WEB_PORT}`;
export const E2E_MAILPIT_URL =
  process.env.E2E_MAILPIT_URL ?? "http://localhost:8025";

export const E2E_PG_HOST = process.env.E2E_PG_HOST ?? "localhost";
export const E2E_PG_PORT = process.env.E2E_PG_PORT ?? "5432";
export const E2E_PG_USER = process.env.E2E_PG_USER ?? "forte";
export const E2E_PG_PASSWORD = process.env.E2E_PG_PASSWORD ?? "forte";

export const E2E_DATABASE_URL = `postgresql+psycopg://${E2E_PG_USER}:${E2E_PG_PASSWORD}@${E2E_PG_HOST}:${E2E_PG_PORT}/${E2E_DB_NAME}`;
export const E2E_ADMIN_DATABASE_URL = `postgresql://${E2E_PG_USER}:${E2E_PG_PASSWORD}@${E2E_PG_HOST}:${E2E_PG_PORT}/postgres`;

export function buildApiEnv(): Record<string, string> {
  const base: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined) base[k] = v;
  }
  return {
    ...base,
    FORTE_ENV: "dev",
    FORTE_DATABASE_URL: E2E_DATABASE_URL,
    FORTE_ENCRYPTION_KEY:
      process.env.FORTE_ENCRYPTION_KEY ??
      "9M4KS6XrbaQX0kvWX_CWIqUPWRDGrJM2VayH8EeIATQ=",
    FORTE_WEB_BASE_URL: E2E_WEB_URL,
    FORTE_API_BASE_URL: E2E_API_URL,
    FORTE_SESSION_COOKIE_SECURE: "false",
    FORTE_DEV_LOGIN_ENABLED: "true",
    FORTE_EMAIL_SENDER: "smtp",
    FORTE_SMTP_HOST: process.env.FORTE_SMTP_HOST ?? "localhost",
    FORTE_SMTP_PORT: process.env.FORTE_SMTP_PORT ?? "1025",
    FORTE_PAYMENTS_WEBHOOK_SECRET:
      process.env.FORTE_PAYMENTS_WEBHOOK_SECRET ?? "dev-webhook-secret",
    FORTE_MOCK_PAYOUT_DELAY_SECONDS:
      process.env.E2E_MOCK_PAYOUT_DELAY_SECONDS ?? "1",
    FORTE_MOCK_PAYOUT_OUTCOME: "paid",
    FORTE_STORAGE_BACKEND: "s3",
    FORTE_S3_ENDPOINT: process.env.FORTE_S3_ENDPOINT ?? "http://localhost:9100",
    FORTE_S3_PUBLIC_ENDPOINT:
      process.env.FORTE_S3_PUBLIC_ENDPOINT ?? "http://localhost:9100",
    FORTE_S3_BUCKET: E2E_S3_BUCKET,
    FORTE_S3_REGION: process.env.FORTE_S3_REGION ?? "us-east-1",
    FORTE_S3_ACCESS_KEY: process.env.FORTE_S3_ACCESS_KEY ?? "forte",
    FORTE_S3_SECRET_KEY:
      process.env.FORTE_S3_SECRET_KEY ?? "forte-dev-secret",
    FORTE_PAYSTUB_URL_TTL_SECONDS: "60",
  };
}

export function buildWebEnv(): Record<string, string> {
  const base: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined) base[k] = v;
  }
  return {
    ...base,
    PORT: String(E2E_WEB_PORT),
    FORTE_API_URL: E2E_API_URL,
    NEXT_TELEMETRY_DISABLED: "1",
  };
}
