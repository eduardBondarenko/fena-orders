# Technical decisions

## Data integrity and transactions

- **PostgreSQL is the concurrency authority.** Mutations use Prisma interactive transactions and row-level `FOR UPDATE` locks rather than relying on browser-side checks. Physical stock, reservations, coupon counters, order/payment state, customer counters, and outbox writes commit or roll back together.
- **Lock ordering is deliberate.** Order creation serializes on customer then locks its merged/sorted product IDs and optional coupon. Payment and expiration lock the order, then customer, products in order, and coupon. Refund locks the order and its products. This shared order prevents avoidable cycles between the paths that touch the same resources.
- **Use the database clock for deadlines.** Payment and expiry read PostgreSQL `clock_timestamp()` only after relevant row locks. Application clock skew therefore cannot allow payment after the effective deadline.
- **Retry only recognized transient transaction failures.** The transaction runner retries serialization/deadlock codes at most three times. Other errors surface immediately; exhaustion returns a retryable service-unavailable error rather than a success-shaped response.
- **Constraints are a second integrity boundary.** Unique indexes and check constraints reinforce idempotency, one-refund-per-order, nonnegative counters, and resource relationships. Application checks provide domain-specific errors; database constraints protect concurrent writers.

## Financial values

- PostgreSQL `BIGINT` and JavaScript `bigint` carry monetary minor units. API serialization uses base-10 strings to avoid JSON number precision loss.
- Exchange rates are parsed into integer rational values; conversion, discount, and VAT use integer arithmetic and explicit HALF_UP rounding.
- Every computed monetary intermediate is checked against PostgreSQL's signed 64-bit range before persistence.
- Orders store the complete price/tax/discount/conversion snapshot. Catalogue prices and rate changes affect new quotes, not historical orders.

## API and frontend

- NestJS modules separate customers, products, orders, health, and notifications. DTO validation transforms query values, whitelists known properties, rejects unknown fields, and enforces bounded quantities, comments, and pagination.
- Raw SQL is used for lock-sensitive operations and worker claims with Prisma tagged templates, not string-concatenated request values.
- The React app keeps server state in TanStack Query and cart state in Zustand with local persistence. Mutation success invalidates relevant order/catalogue/history queries; checkout obtains a server quote rather than trusting client arithmetic.
- Checkout requires a quote no older than 30 seconds before enabling order creation. Stale quotes are disabled until the customer explicitly refreshes; the server still revalidates stock and eligibility at order creation.
- React Router routes use `React.lazy` and accessible loading UI so non-visited routes are not eagerly loaded. The latest recorded production build before this review measured the primary bundle at approximately 458.48 kB raw / 144.52 kB gzip, versus 716.23 kB / 218.45 kB gzip before route splitting. Re-run the production build after source changes for current sizes.
- Browser mutation keys are retained in session storage for ambiguous network outcomes and cleared on definitive completion/failure. The API remains authoritative for key scope, hashes, and replay.

## Workers and notification delivery

- The standalone worker process starts both expiration and notification pollers. Each poller prevents overlapping work within its process; SQL row locks and leases coordinate multiple worker instances.
- Expiration selects at most 25 candidates per batch. Outbox polling claims at most 10 events per batch and uses a unique lock token; final expired leases are reaped in batches of at most 10.
- The outbox transaction is short; the simulated sender runs after the claim transaction. Completion/failure updates require the current token and unexpired lease. A crash after provider acceptance but before completion can deliver a duplicate, so semantics are at-least-once.
- Retry delays grow exponentially, are capped at one day, and terminate after the configured finite number of attempts. Terminal failures remain visible in database state; operational alerting and a replay tool are not implemented.

## Dependency remediation

Compatible patched transitive releases were not available from the installed parent-package versions at review time: Prisma 7.10.1's `@prisma/config` requested `effect` 3.20.0, and Nest CLI 12.0.15 requested `minimatch` 11.0.9. The root package therefore pins only the affected child dependencies through scoped overrides:

- [GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw) (high): `effect` 3.20.0 under `prisma` → `@prisma/config`; the advisory concerns catastrophic regex backtracking for certain `Schema.TemplateLiteral` inputs. This is a dev-tool dependency path, and the application does not directly import Effect. It is patched at 3.22.1.
- [GHSA-3924-r96c-gp9w](https://github.com/advisories/GHSA-3924-r96c-gp9w) (low): `minimatch` 11.0.9 under `@nestjs/cli`; the advisory concerns matcher-cache option poisoning. This is a dev-tool dependency path. It is patched at 11.0.10.

The lockfile resolves these exact paths. Both `npm audit` and `npm audit --omit=dev` report zero vulnerabilities after remediation. Remove the overrides when compatible parent releases include the patches.

## Testing strategy and isolation

- Unit tests cover calculations, validation, mutation/idempotency logic, worker lifecycle, and failure handling.
- PostgreSQL integration tests exercise real row locks, constraints, transactions, and outbox behavior against an explicitly supplied local `_test` database.
- Playwright tests use a separate explicitly configured `fena_orders_browser_test` database and real browser→Vite→NestJS→PostgreSQL traffic; they do not mock API endpoints.
- Test databases are separate from development. Browser test fixtures intentionally accumulate, and the insert-only seed does not reset them. No test command should be pointed at a production database.
