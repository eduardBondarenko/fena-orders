# AI-assisted development

AI assistance supported scoped implementation and review tasks. The candidate remained responsible for interpreting the assessment, selecting assumptions where requirements left behavior open, reviewing changes, and validating the application. This document distinguishes assessment requirements from implementation choices; it does not reproduce purported historical AI conversations.

## Assessment requirements and candidate-selected assumptions

The original assessment requirements called for an e-commerce ordering application with catalogue, checkout, payments, refunds, backorder handling, persistence, and worker-driven processing. Those feature requirements are distinct from the following business assumptions selected to make underspecified behavior concrete:

- **Inventory:** Physical stock is never allowed to go negative; reservations are tracked separately and stock availability is strict.
- **Coupons:** Coupon use is limited, with reservations held while an order is pending and consumed on successful payment.
- **Currency:** Explicit catalogue prices take precedence; a mock conversion fallback is used when a customer's currency has no direct product price.
- **Backorders:** An unavailable eligible product creates a non-binding request for review; it does not create an order or take payment.

These are documented as candidate-selected assumptions in [business-rules.md](./business-rules.md), not represented here as exact quotations or decisions dictated verbatim by the original requirements.

## Verified AI-assisted work

- Scoped tasks were used to implement and review the NestJS/Prisma persistence, React feature routes, and browser journeys.
- Review work examined transaction boundaries, row locking, payment-versus-expiration races, idempotency, financial arithmetic, worker retries, request validation, and test-database isolation.
- Full-stack testing uncovered worker startup failure caused by missing Nest decorator metadata in its development runner; the runner was changed to use Nest's compiler.
- Browser testing exposed a mobile header overflow, which was corrected and tested at 375px, 768px, and 1440px.
- Route-level lazy loading was introduced, and bundle sizes were measured before and after the change. The previously recorded comparison was approximately 716.23 kB raw / 218.45 kB gzip before splitting and 458.48 kB / 144.52 kB gzip after splitting.
- Transitive `effect` and `minimatch` advisories were investigated and addressed with narrowly scoped dependency overrides, followed by clean-install and audit checks.

No historical AI prompt excerpts are included because a reliable transcript of the original prompts is not maintained as project documentation. Claims about implementation and validation should be checked against the source, tests, and current command output rather than inferred from AI assistance.
