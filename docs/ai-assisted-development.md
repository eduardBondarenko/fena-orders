# AI-assisted development

AI assistance was used to accelerate scoped implementation and review work. The candidate remained responsible for specifying business behavior, evaluating generated changes, checking the repository, and validating the resulting application. AI output was treated as a proposal, not as evidence that code or tests were correct.

## Verified examples from this project

- Requirements were translated into separate product, order, payment, backorder, and worker workflows. The assessment explicitly specified separate physical and reserved stock rather than permitting negative inventory, limited coupon use, mock currency conversion when a direct price is missing, and a non-binding backorder request path.
- Scoped implementation tasks were used for NestJS/Prisma persistence, React feature routes, and browser journeys rather than asking for an unrelated full rewrite.
- The final review examined row-lock/transaction behavior, payment-versus-expiration races, idempotency, financial arithmetic, worker retry semantics, API validation, and test-database safety.
- Full-stack startup and browser testing exposed concrete issues. The worker's development command was changed from `tsx` to Nest's compiler because Nest decorator metadata was missing at runtime. Browser validation also uncovered a mobile header overflow, which was corrected and checked at 375px, 768px, and 1440px.
- Route-level `React.lazy`/`Suspense` loading was introduced and production bundle sizes were measured. The last recorded comparison was approximately 716.23 kB raw / 218.45 kB gzip before splitting and 458.48 kB / 144.52 kB gzip after splitting; current output should be remeasured after this review's source changes.
- Dependency advisories for transitive `effect` and `minimatch` releases were checked against parent dependency ranges, narrowly scoped overrides were evaluated, and a clean install/audit was used to validate the proposed resolution.

## Representative request excerpts

The following short excerpts are drawn from the assessment instructions and illustrate the constraints used to guide AI-assisted work:

> “Rejecting negative physical inventory and introducing separate stock reservations.”

> “Designing a non-binding backorder workflow.”

> “Reviewing transaction and concurrency risks.”

> “Introduce route-level code splitting using React.lazy and Suspense where appropriate.”

> “Do not reset, truncate or delete existing development data.”

These excerpts are not claims that AI made the underlying business decisions. The candidate selected and assessed the required behavior, reviewed implementation results, and used actual test/build/browser outcomes to guide fixes. No test result or manual review is claimed solely because an AI tool suggested it.
