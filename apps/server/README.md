<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Description

[Nest](https://github.com/nestjs/nest) framework TypeScript starter repository.

## Project setup

```bash
$ npm install
```

## Compile and run the project

```bash
# development
$ npm run start

# watch mode
$ npm run start:dev

# production mode
$ npm run start:prod
```

## Run tests

```bash
# unit tests
$ npm run test

# e2e tests
$ npm run test:e2e

# test coverage
$ npm run test:cov
```

## Order quotes

`POST /api/orders/quote` calculates a read-only quote from current customer,
product, coupon, and exchange-rate records. It does not create an order or
reserve stock or coupons. Order creation must repeat validation and pricing
inside its database transaction. Quotes accept 1-50 item entries, with a maximum
quantity of 100 per product after duplicate product IDs are merged. The
customer's delivery country determines VAT (GB 20%, IE 23%), independently of
the order currency. Converted unit prices use the latest rate effective at
calculation time and round HALF_UP to a minor currency unit.

The configured VAT rates follow the UK and Irish standard rates:
[GOV.UK VAT rates](https://www.gov.uk/vat-rates) and
[Irish Revenue VAT rates](https://www.revenue.ie/en/vat/vat-rates/search-vat-rates/current-vat-rates.aspx).

`POST /api/orders` requires an `Idempotency-Key` header and atomically reserves
available stock and optional coupon usage while creating the order snapshots.
The key is scoped to the customer, limited to 255 characters, and equivalent
normalized requests replay the stored response without repeating reservations.
Current row-lock order is customer, products in ascending ID order, then
customer-owned coupon; timestamp and eligibility reads follow those locks.
Future payment, refund, and expiration workflows must use a consistent resource
lock order to avoid deadlocks and preserve the product and coupon checks.
Only PostgreSQL deadlock and serialization failures (plus Prisma's explicit
transaction conflict code) receive up to two bounded retries.

`GET /api/orders` supports `page` (1-based, default 1), `limit` (default 20,
maximum 100), and optional normalized customer `email`; `GET /api/orders/:id`
returns persisted snapshots. These endpoints currently have no authentication
or ownership checks and are assessment-only; a production deployment must
authorize access to orders.

## Simulated payments and order expiration

`POST /api/orders/:id/payments` requires an `Idempotency-Key` header and a
body of `{"outcome":"success"}` or `{"outcome":"failure"}`. New attempts return
201; replays with the same key and outcome return 200. A key reused with a
different outcome, or a new attempt against a terminal order, returns 409.
Payment amounts and currency always come from the persisted order snapshot.
Failure is deterministic (`simulated_failure`) and leaves reservations and the
original payment deadline unchanged. Successful payment consumes the reserved
inventory and coupon, marks the order paid, and inserts one `ORDER_PAID` outbox
event in the same transaction. The event payload contains immutable customer,
item, monetary, and payment-time snapshots; monetary values are integer strings.
No real payment provider or external email provider is integrated; email
delivery is simulated by the standalone outbox worker.

The API and expiration worker share order expiration logic. Each existing-order
mutation locks the order, customer, products in ascending ID order, and coupon,
then obtains `clock_timestamp()` and evaluates the persisted deadline. A payment
request that discovers an overdue order commits its expiration/release
transaction before returning `409 order_expired`.

The worker is an independent Nest application context and starts only through
its worker entry point (it does not run inside API or test contexts). It scans
the partial expiration index in batches, claims each candidate using
`FOR UPDATE SKIP LOCKED`, and processes each order in its own transaction.
Overdue orders are recovered by polling after process restart.

Local development starts the standalone worker alongside the web app and API.
That worker independently polls order expirations and transactional outbox
notifications; API requests do not send email:

```sh
npm run dev
```

Run both workers independently with `npm run dev:worker`, or run
`npm run build` followed by `npm run worker:prod`. The process polls immediately
at startup, bounds each pass to ten individually leased outbox events, avoids
overlapping passes, and waits for active work before disconnecting Prisma.
`EXPIRATION_POLL_INTERVAL_MS` and `OUTBOX_POLL_INTERVAL_MS` default to 1000ms.
`OUTBOX_LEASE_MS` defaults to 30000ms. These settings must be positive
32-bit millisecond intervals.

## Outbox email notifications

The worker supports immutable `ORDER_PAID` and
`BACKORDER_REQUEST_CREATED` events. Each event is claimed in a short PostgreSQL
transaction using `FOR UPDATE SKIP LOCKED`; its attempt is incremented once,
and a unique lock token and database-time lease are committed before rendering
or delivery. Completion and failure updates require the same token, processing
status, and an unexpired lease. Expired leases are reclaimable; an expired
final-attempt lease is marked failed with an uncertain-delivery explanation.
Processed and failed events are retained for operational history.

Delivery is simulated locally and never contacts an email provider.
`EMAIL_MAX_ATTEMPTS` (default 5) is copied onto new events;
`EMAIL_RETRY_BASE_DELAY_MS` (default 5000) determines exponential retry delays
of `base * 2^(attempts - 1)`, capped at 24 hours. Existing events keep their
persisted `maxAttempts`. Set `EMAIL_SIMULATED_FAILURES=N` to fail persisted
attempt numbers 1 through N for each event before simulated success; setting N
to at least the event's max attempts demonstrates repeated failure and
exhaustion. A temporary failure returns the event to pending with its next
attempt time; malformed or unsupported payloads fail permanently.

Set `EMAIL_PREVIEW=true` outside production to log the rendered message locally
for development demonstrations. Preview output contains recipient data and
must not be enabled in production. For example, with the root `.env` loaded:

```sh
# Preview an order payment confirmation using the worker
$env:EMAIL_PREVIEW = "true"
npm run dev:worker

# Fail the first two delivery attempts, then simulate success
$env:EMAIL_SIMULATED_FAILURES = "2"
$env:EMAIL_RETRY_BASE_DELAY_MS = "100"
npm run dev:worker
```

The outbox provides durable, at-least-once processing with bounded retries,
not exactly-once external delivery. A crash after a provider accepts a message
but before `PROCESSED` is persisted can result in duplicate delivery after
lease recovery. The stable outbox event ID is passed to the sender as its
delivery identifier; a production provider integration can use provider-side
idempotency or deduplication where available.

## Refunds and backorder requests

`POST /api/orders/:id/refund` requires an `Idempotency-Key` header and an
empty JSON body. It creates a full refund only for a completed, successfully
paid order. The refund amount and currency are copied from the persisted
successful payment; the request never accepts a client-supplied amount.
Repeating the same request with the same key returns the existing refund,
while another key after a refund exists returns `409 refund_already_exists`.
Refund creation, the order's `refunded` state, its refund timestamp, and
inventory restoration commit atomically. For this assessment, refunded
quantities are restored to sellable physical inventory immediately; a
production returns workflow should only restore inventory after goods have
been received and inspected. Partial refunds are not supported.

`POST /api/backorder-requests` accepts a customer's email, product ID,
positive quantity, and optional comment, and requires an `Idempotency-Key`
header. A request is accepted only when the product has no available stock and
allows supply requests. This is a non-binding request for a partial or full
shortage; it does not reserve inventory, set a price, guarantee supply or
delivery, or take payment. The persisted outbox event records that availability
is under review and that the customer should expect a response within 2–3
business days; its confirmation notification is processed by the standalone
simulated email worker. Replaying
the same customer-scoped key and normalized request returns the original
request, while a changed request with that key is rejected.

`GET /api/backorder-requests` lists requests (with the same pagination and
optional email filter as orders), and `GET /api/backorder-requests/:id`
returns a request by ID. These order and backorder endpoints currently have
no authentication or ownership checks and are assessment-only; production
deployments must enforce access control.

## Deployment

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ npm install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Observability

In production applications, observability is essential for understanding how your system behaves, detecting issues early, and maintaining reliable performance.

[NestJS Observe](https://observe.nestjs.com) automatically instruments your NestJS application, giving you deep visibility into your system with minimal setup:

- **Distributed tracing:** Follow requests across services and understand how they flow through your system.
- **Waterfall analysis:** Visualize request execution and identify slow operations, bottlenecks, and unexpected delays.
- **Performance analysis:** Analyze application performance in real time and quickly pinpoint areas that need optimization.
- **Metrics:** Track key application and infrastructure metrics to understand system health and performance trends.
- **Logging:** Centralize and correlate logs with traces and other telemetry to make debugging easier.
- **Error tracking:** Detect errors quickly and investigate their root causes with the surrounding context.
- **SLA monitoring:** Track service-level objectives and identify when your application is approaching or exceeding defined thresholds.
- **Alarms and alerts:** Set up alerts for critical errors, performance degradation, SLA violations, and other anomalies so your team can react quickly.

To add it to this project, run this and approve the code it prints at [observe.nestjs.com/link](https://observe.nestjs.com/link) - signing up for free if you have no account:

```bash
$ npx @nestjs/observe link
```

It installs `@nestjs/observe`, wires it into `AppModule` and `main.ts`, and writes the app key and secret into `.env`, which every `nest start` script (`start`, `start:dev`, `start:debug`) then loads. In production, set `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` in the environment instead.

Or do it by hand:

```bash
$ npm install @nestjs/observe
```

Then follow the [setup guide](https://docs.nestjs.com/observability/sdk) - it takes a single import and an app key.

The free plan needs no payment details and covers 300,000 events a month. You can also browse the [live demo](https://www.observe-demo.nestjs.com/dashboard) first - the whole dashboard over a busy service's data, with nothing to install.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Auto-instrument your application with [NestJS Observe](https://observe.nestjs.com). Distributed tracing, metrics, and logging made easy. Error tracking and performance monitoring for your NestJS applications.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).
