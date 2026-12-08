# Fena Orders

Fena Orders is a full-stack commerce assessment demonstrating an API-backed catalogue, server-calculated checkout, inventory and coupon reservations, simulated payment and refund workflows, non-binding backorder requests, and asynchronous order-expiration and notification workers.

## Implemented functionality

- Product catalogue, customer lookup, persistent cart, checkout quote, and paginated order/backorder history.
- PostgreSQL transactions for order, payment, expiration, refund, and backorder mutations.
- Physical stock and separately reserved stock; the available quantity is `inStock - reservedStock`.
- Immutable order, item, tax, discount, and exchange-rate snapshots.
- Limited customer coupons and deterministic GBP/EUR conversion when a direct catalogue price is absent.
- Simulated successful/failed payments and full refunds; no real payment provider or email service is connected.
- Transactional outbox with bounded polling, leases, retry backoff, and simulated email delivery.
- A real API-backed Playwright browser suite using a dedicated database.

## Technology

- Node.js 24.x and npm workspaces
- React 19, TypeScript, Vite 8, Material UI, React Router, TanStack Query, Zustand
- NestJS 12, class-validator, Prisma ORM 7, `@prisma/adapter-pg`
- PostgreSQL 17
- Vitest, Testing Library, Supertest, and Playwright

## Prerequisites

- Node.js `>=24 <25` and npm
- Docker Desktop (or Docker Engine with Compose)
- Chromium for Playwright browser tests

## Fresh clone setup

### 1. Configure environment

Copy `.env.example` to `.env`, then set a private local PostgreSQL password and the explicit test-database URLs. Do not commit `.env`.

PowerShell:

```powershell
Copy-Item .env.example .env
```

Unix:

```sh
cp .env.example .env
```

Set `DATABASE_URL` to the development database `fena_orders`; set `TEST_DATABASE_URL` and `BROWSER_TEST_DATABASE_URL` to distinct local databases ending in `_test`. The integration-test runner refuses a missing, remote, or non-`_test` database URL. The browser runner specifically requires `fena_orders_browser_test`; it never silently uses `DATABASE_URL`.

Install dependencies and generate the Prisma Client:

```sh
npm ci
npm exec --workspace=apps/server -- prisma generate
```

### 2. Start PostgreSQL, migrate, and seed

```sh
npm run db:up
npm exec --workspace=apps/server -- prisma migrate deploy
npm run db:seed --workspace=apps/server
```

`migrate deploy` applies the checked-in migrations without resetting data. The seed uses upserts that create missing demo fixtures but do not reset existing inventory, coupon counters, or customer history.

### 3. Start the application

```sh
npm run dev
```

The frontend is at <http://localhost:5173>, the API is at <http://localhost:3000/api>, and the database health check is <http://localhost:3000/api/health>. `npm run dev` starts the Vite frontend, NestJS API, and a separate worker process. That worker starts both expiration and outbox-notification polling. By default, the API binds to loopback (`127.0.0.1`); configure `API_HOST` deliberately if a different local binding is required.

## Demo walkthroughs

Seeded customer email addresses:

| Customer | Email | Delivery country / currency |
|---|---|---|
| John Smith | `john@example.com` | GB / GBP |
| Emma Murphy | `emma@example.com` | IE / EUR |
| Oliver Brown | `oliver@example.com` | GB / EUR |
| Aoife Kelly | `aoife@example.com` | IE / GBP |

These are demo identities, not authentication credentials. Customer lookups and order history are unauthenticated.

- **Coupon checkout:** use John with `WELCOME10` (one use) or `FURNITURE15` (furniture only, one use). Emma has `ELECTRONICS5` (up to three uses). Coupons are customer-specific.
- **Currency conversion:** use Oliver (EUR) and the Standing Desk (GBP-only). The seeded mock GBP→EUR rate is `1.17`; the quote and persisted order include the rate snapshot. The rate is demonstration data, not a live feed.
- **Backorder request:** use the Living Room Sofa, which is unavailable but accepts supply requests. Submitting a request takes no payment and reserves no stock.
- **Payment and refund simulation:** create an order, then use the order-detail action to simulate success or failure. A paid order can be fully refunded from its details. These actions update local database state only; they do not call a payment provider.
- **Email simulation:** the outbox worker processes paid-order and backorder events and marks them processed through the simulated sender. `EMAIL_PREVIEW=true` prints rendered local preview content and is accepted only when `NODE_ENV=development`; keep it disabled by default.
- **Expiration:** unpaid orders use the configured deadline (10 minutes by default). The independent worker expires them, releases stock/coupon reservations, and the frontend displays persisted status. Failed payment attempts do not extend the deadline.

## Tests and checks

### Unit and frontend checks

```sh
npm run build
npm test --workspace=apps/web
npm run lint --workspace=apps/web
npm test --workspace=apps/server
npm run lint --workspace=apps/server
```

### PostgreSQL integration tests

Provision an empty local database such as `fena_orders_integration_test`, set `TEST_DATABASE_URL` in the root `.env`, and apply migrations to it before the first run. Never point it at `fena_orders` or another development/production database. From a local Compose PostgreSQL service, create it once with:

```sh
docker compose exec -T postgres createdb -U fena fena_orders_integration_test
```

Set `TEST_DATABASE_URL` in the root `.env`. Before the first integration run, apply migrations to that exact URL (not the development `DATABASE_URL`).

PowerShell:

```powershell
$testLine = Get-Content .env | Where-Object { $_ -match '^TEST_DATABASE_URL=' } | Select-Object -First 1
if (-not $testLine) { throw 'Set TEST_DATABASE_URL in .env first' }
$previousDatabaseUrl = $env:DATABASE_URL
$env:DATABASE_URL = $testLine.Substring('TEST_DATABASE_URL='.Length)
Push-Location apps/server
try { npx prisma migrate deploy } finally {
  Pop-Location
  if ($previousDatabaseUrl) { $env:DATABASE_URL = $previousDatabaseUrl }
  else { Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue }
}
```

Unix:

```sh
test_url="$(sed -n 's/^TEST_DATABASE_URL=//p' .env)"
test -n "$test_url" || { echo "Set TEST_DATABASE_URL in .env first" >&2; exit 1; }
(cd apps/server && DATABASE_URL="$test_url" npx prisma migrate deploy)
```

Then run the integration suite:

```sh
npm run test:e2e --workspace=apps/server
```

The e2e config requires the explicit `TEST_DATABASE_URL`, verifies a local PostgreSQL host and `_test` database name, and assigns it to the application connection. Test-created records are uniquely identified and cleaned up by their suites; no suite resets or truncates the database.

### Real browser tests

Provision/configure `BROWSER_TEST_DATABASE_URL` explicitly for a local PostgreSQL database named exactly `fena_orders_browser_test`. The browser runner applies the existing migrations and starts the real frontend, API, and workers against that database. It refuses to fall back to `DATABASE_URL`; test fixtures intentionally accumulate there and are isolated from development data.

Install Chromium once:

```sh
npx playwright install chromium
```

Then run:

```sh
npm run test:browser
```

The suite uses real HTTP and PostgreSQL, stable role/label selectors, failure screenshots and traces, and worker-backed expiry/outbox checks. It does not mock API endpoints. Browser test ports are 3100 and 5174. Do not run these tests against a public or production database.

### Database and audit commands

```sh
npm run db:status
npm run db:logs
npm audit
npm audit --omit=dev
```

## Configuration

See [.env.example](./.env.example). Important settings include:

- `DATABASE_URL`, `PORT`, `API_HOST`, and required `FRONTEND_URL`
- `ORDER_EXPIRATION_MINUTES` (default 10)
- `EXPIRATION_POLL_INTERVAL_MS`, `OUTBOX_POLL_INTERVAL_MS`, and `OUTBOX_LEASE_MS`
- `EMAIL_MAX_ATTEMPTS` (default 5), `EMAIL_RETRY_BASE_DELAY_MS`, `EMAIL_SIMULATED_FAILURES`, and development-only `EMAIL_PREVIEW`
- Explicit, separate `TEST_DATABASE_URL` and `BROWSER_TEST_DATABASE_URL`

## Known limitations

- The API has no authentication or authorization. Email-address-based lookups are not access control; do not expose order, payment, refund, or backorder endpoints publicly.
- Payments, refunds, and email delivery are simulations. No payment-provider integration, verified webhook, or real email delivery exists.
- Exchange rates are seeded mock data, not an external/current market feed.
- Workers are at-least-once for external notification delivery, with bounded retries; a real email provider could receive duplicates after an ambiguous send outcome.
- Test fixtures and browser-test records accumulate in their dedicated test databases; do not repoint those databases at development data.
- The project is an assessment implementation, not a production deployment. See [production readiness](./docs/production-readiness.md).

## Further documentation

- [Architecture and data flows](./docs/architecture.md)
- [Business rules and assumptions](./docs/business-rules.md)
- [Technical decisions](./docs/technical-decisions.md)
- [Production readiness and remaining risks](./docs/production-readiness.md)
- [AI-assisted development](./docs/ai-assisted-development.md)
