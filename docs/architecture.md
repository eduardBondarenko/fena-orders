# Architecture

## Implemented local architecture

Solid arrows are implemented runtime/data flows. Payment and email components are simulations.

```mermaid
flowchart LR
  Browser["React storefront<br/>Vite / Material UI"]
  Contracts["Shared TypeScript contracts"]
  API["NestJS REST API<br/>validation / business modules"]
  Worker["Standalone worker process<br/>expiration + outbox pollers"]
  DB[("PostgreSQL 17")]
  Prisma["Prisma 7<br/>PostgreSQL driver adapter"]
  Pay["Simulated payment outcomes"]
  Email["Simulated email sender"]

  Browser -->|"HTTP /api (Vite proxy in dev)"| API
  Browser -. "compile-time types" .-> Contracts
  API -. "compile-time types" .-> Contracts
  API --> Prisma
  Worker --> Prisma
  Prisma --> DB
  API -->|"persist payment attempt"| Pay
  API -->|"transactional outbox events"| DB
  Worker -->|"claim / retry / mark events"| DB
  Worker -->|"render and simulate delivery"| Email
```

The frontend, API, and standalone worker are separate processes in local development. The API owns HTTP requests; the worker starts the expiration and outbox pollers. Both use Prisma and the same configured PostgreSQL database. The outbox event is committed in the same transaction as the business mutation that emits it.

## Proposed production architecture (not implemented)

Dashed boxes and arrows below are future components, not deployed infrastructure.

```mermaid
flowchart LR
  User["Customer browser"]
  CDN["Static frontend hosting / CDN"]
  Gateway["Load balancer / API gateway"]
  API1["Stateless API instance"]
  API2["Stateless API instance"]
  Workers["Independently scalable worker pool"]
  DB[("Managed PostgreSQL<br/>backups / HA")]
  Outbox["Transactional outbox<br/>in PostgreSQL"]
  Payment["Real payment provider<br/>verified webhooks"]
  Email["Real email provider"]
  FX["Exchange-rate provider"]
  Ops["Monitoring / alerting"]
  Secrets["Secrets manager"]

  User --> CDN
  User --> Gateway
  Gateway --> API1
  Gateway --> API2
  API1 --> DB
  API2 --> DB
  Workers --> DB
  DB -. "same transaction" .-> Outbox
  Workers -. "at-least-once dispatch" .-> Payment
  Payment -. "verified webhook" .-> Gateway
  Workers -.-> Email
  API1 -. "rate snapshot refresh" .-> FX
  API2 -.-> FX
  API1 -. "credentials" .-> Secrets
  Workers -. "credentials" .-> Secrets
  API1 -. "telemetry" .-> Ops
  API2 -.-> Ops
  Workers -.-> Ops
```

The real payment provider, webhook verification, email service, exchange-rate feed, managed database, gateway, CDN, secret manager, monitoring, and backup controls are not present in this repository. A production design must define provider-specific idempotency, webhook authentication, delivery deduplication, reconciliation, and operational recovery before deployment.

## Order lifecycle

```mermaid
stateDiagram-v2
  [*] --> Quoted: server calculates quote
  Quoted --> Pending: create order / reserve stock and coupon
  Pending --> Pending: failed payment attempt
  Pending --> Completed: successful simulated payment
  Pending --> Cancelled: deadline passes / release reservations
  Completed --> Refunded: full refund / restore inventory
  Completed --> Completed: paid outbox notification processed independently
  Cancelled --> [*]
  Refunded --> [*]
```

## Critical data flows

1. **Quote and order:** the browser sends product IDs, quantities, customer email, and optional coupon. The API looks up catalogue/customer state and calculates price, conversion, discount, VAT, and totals. On order creation, a transaction locks the customer and products in deterministic order, revalidates availability/coupon capacity, reserves inventory and coupon usage, then persists a financial snapshot and the original payment deadline. A quote is not a reservation.
2. **Payment versus expiration:** payment and expiration serialize on the order row. They lock the related customer, products, and coupon in a consistent order, then read `clock_timestamp()` from PostgreSQL after locks are held. One transaction wins; payment cannot succeed after the persisted deadline, and expiration atomically releases the reservations and updates status/counters.
3. **Paid outbox:** successful payment, reservation consumption, order status/counter updates, and the `ORDER_PAID` outbox row commit together. The worker claims a bounded number of events using row locks and lease tokens, then invokes a simulated sender outside the claim transaction. Delivery is at-least-once, not exactly-once.
4. **Backorder request:** a request is accepted only for an unavailable product configured for supply requests. It creates a `pending_review` request and transactional notification event, but does not reserve stock, create a normal order, or take payment.
5. **Refund:** the full-refund path locks the order and products, records one refund for the successful payment amount/currency, restores inventory, and updates order/payment status atomically.
