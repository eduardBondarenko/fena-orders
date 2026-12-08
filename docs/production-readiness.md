# Production readiness

## Assessment verdict

**Suitable for assessment demonstration and local evaluation; not ready for public production deployment.** The code includes transactional business workflows, database constraints, bounded workers, validation, idempotency, and an isolated browser-test path. It intentionally lacks user identity and production payment/email infrastructure.

## Confirmed strengths

- Critical order mutations share Prisma transactions and use PostgreSQL row locks.
- Payment/expiration eligibility uses the database clock after locks.
- Inventory/coupon reservations and release/consumption are atomic with order state.
- Financial calculations use integer minor units/BigInt and persisted snapshots.
- API DTOs validate types, bound quantities/pagination, whitelist properties, and reject unknown fields.
- Lock-sensitive SQL is parameterized through Prisma tagged templates.
- CORS requires a valid configured frontend origin; the default API bind is loopback.
- Outbox claims use bounded batches, lease-token ownership, finite retry, and terminal failure states.
- Unit/integration/browser tests use distinct database roles/configurations; browser tests reject unsafe database targets.
- Current `npm audit` and `npm audit --omit=dev` both report zero vulnerabilities after narrowly scoped transitive dependency patches.

## Blocking production gaps

### Authentication and authorization — critical

There is no authentication or authorization. Customer lookup, order history/details, payments, refunds, and backorder records are addressable through unauthenticated endpoints, including by email or resource ID. CORS is not an access-control boundary. **Do not expose this API publicly** until identity, ownership checks, authorization, abuse controls, and privacy review are implemented.

### External payment and email — high

Payments and refunds only update simulated local state. There is no payment provider, settlement/reconciliation, verified webhook, or provider idempotency. Email is simulated. A production integration must authenticate webhooks, reconcile ambiguous outcomes, protect provider credentials, and account for duplicate delivery; this implementation does not guarantee exactly-once email.

### Operations and resilience — high

No production deployment manifests, managed PostgreSQL configuration, backup/restore procedure, high-availability setup, centralized metrics/tracing/alerts, outbox dead-letter operations, or disaster-recovery playbook are included. Worker errors are logged with code-only summaries, but there is no alerting or operator replay UI. These need to be designed and tested before launch.

### Configuration and environment — medium

The API requires `FRONTEND_URL`, and defaults to loopback binding. A deployment must provide explicit safe origins, private DB connectivity, secrets management, TLS termination, correct health probes, and network policy. `.env.example` values are illustrative local settings only. Do not deploy its sample credentials.

### Exchange rates and business validation — medium

FX rates are seeded mock values and do not refresh from a provider. VAT rates and supported currencies are fixed to assessment assumptions. Validate legal/tax requirements, price rounding, currency coverage, and rate source/retention with the actual operating business.

### Test-data lifecycle — low

Browser test customers/products/orders intentionally accumulate in `fena_orders_browser_test`; seeded upserts do not reset state. Repeated runs use unique fixtures, but the test database can grow over time. Do not clean it by truncating a shared or development database.

## Security checklist before exposure

- Implement login/identity, per-customer ownership and authorization on every read/mutation endpoint.
- Add rate limiting, request-size limits, anti-automation controls, and privacy/retention rules for personal data.
- Use a managed secrets store and TLS for database/provider connections; rotate all credentials.
- Configure strict production CORS origins, API host/network binding, gateway policy, and security headers.
- Integrate a real payment provider with verified webhooks, deduplication, reconciliation, and refunds.
- Integrate an email provider and define operational handling for duplicate delivery, terminal outbox failure, and replay.
- Add production monitoring, alerting, structured privacy-safe logs, managed DB backups, restore drills, and worker scaling/failure recovery tests.
- Replace mock FX and confirm tax and consumer-protection rules for each supported jurisdiction.
- Run dependency/build/security checks in CI and review override removal when parent packages publish patched releases.
