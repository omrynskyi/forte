# Forte Frontend E2E Journey Tests

End-to-end Playwright suite exercising the real Next.js frontend, FastAPI backend,
PostgreSQL database, Mailpit SMTP inbox, and MinIO S3 storage across all five PRD
journeys.

## Prerequisites

Start the local infrastructure containers once:

```bash
make up
```

Install the Chromium browser binary once (if not cached):

```bash
cd web && npx playwright install chromium
```

## Running

```bash
make test-e2e                                          # full suite
cd web && npx playwright test e2e/journey-1-*.spec.ts  # single journey
cd web && npm run test:e2e:ui                          # interactive Playwright UI
```

## Isolation guarantees

- Uses a dedicated Postgres database (`forte_e2e`, override with `E2E_DB_NAME`) and
  a dedicated versioned MinIO bucket (`forte-paystubs-forte-e2e`, override with
  `E2E_S3_BUCKET`) — never touches the dev `forte` database or `forte-paystubs` bucket.
- Runs FastAPI on `:8190` (`E2E_API_PORT`) and Next.js on `:3190` (`E2E_WEB_PORT`)
  with `FORTE_MOCK_PAYOUT_DELAY_SECONDS=1` so live Processing → Paid webhook transitions
  finish quickly.
- Each journey calls `resetScene("demo" | "demo_paid" | "empty")` before running so
  tests are repeatable and order-independent.

## Journey map

1. `journey-1-auth-setup-team.spec.ts` — Magic-link signup (Mailpit), company setup wizard, team/roles + `last_admin`, role guards
2. `journey-2-employees-onboarding-hours.spec.ts` — Employees list/record, phone 3-step onboarding + account, phone log hours, PM timesheets reject/approve
3. `journey-3-payroll-run-paystub.spec.ts` — Regular run preview/submit, locked timesheets, preview paystub, Admin approve → live Processing → Paid webhook, plain-language paystub + MinIO PDF download
4. `journey-4-corrections.spec.ts` — Off-cycle correction from paid paystub, Admin approve → Paid, employee correction badge + PDF
5. `journey-5-termination-former-audit.spec.ts` — End employment + CA final paycheck run → Paid, Former employee read-only phone view + PDF, History & Audit log (Admin + PM scoped, zero PII leakage)
