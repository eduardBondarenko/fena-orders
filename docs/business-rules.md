# Business rules and assumptions

This assessment implements the following explicit rules. Monetary amounts are integer minor units (pence/cents); API amounts are serialized as decimal strings.

| Rule | Behavior and rationale |
|---|---|
| Physical inventory | `inStock` is physical stock; `reservedStock` is separate. Available stock is their difference. Regular orders must fit available stock, so a pending order never makes physical inventory negative. |
| Reservation lifecycle | Creating a pending order reserves stock. A failed payment preserves the reservation and original deadline. Payment consumes the reservation; expiration releases it; full refund restores the physical quantity. |
| Backorders | Requests are separate, non-binding supplier-review records. Only unavailable products explicitly permitting requests accept them. They create neither payment nor normal order and do not reserve future stock; availability, price, and delivery are not guaranteed. |
| Customer country and currency | Delivery country determines the VAT rate; order currency is independently stored on the customer. This allows country/currency combinations such as GB/EUR. |
| Direct and converted prices | A direct price in the customer's currency takes precedence, including a direct zero price. If absent, the other currency's price is converted using the latest stored rate effective at or before quote time. No live exchange-rate provider is used. |
| Currency conversion | Rates are represented as decimal strings and converted through integer rational arithmetic. The order stores original amount/currency, converted amount, rate, source, and rate effective time. |
| Tax and rounding | Assessment rates are GB 20% and IE 23%. VAT is calculated on each item's post-discount net amount and rounded HALF_UP per line; totals are sums of line amounts. This makes quote and persisted values deterministic. |
| Coupons | Coupons belong to a customer, can optionally target a category, and have a maximum use count. The system checks `usedCount + reservedCount` while locking the coupon. Order creation reserves a use; successful payment converts it to used; expiration releases the reservation. A failed payment retains the reservation. Refund does not restore coupon usage. |
| Payment deadline | The default deadline is ten minutes from order creation (`ORDER_EXPIRATION_MINUTES`). The persisted deadline is immutable across failed attempts. Database time is checked after locks are acquired to resolve payment/expiration races. |
| Expiration | The worker expires overdue pending orders atomically, releases stock and coupon reservations, and increments the customer's abandoned-order count. No browser activity is needed. |
| Refund | Only full refunds are supported, for a completed/paid order with a matching successful payment. A unique refund per order prevents duplicate refunds. Inventory is restored; coupon usage and historical completed-order counters are retained. |
| Customer counters | Successful payment increments the completed counter; expiration increments the abandoned counter. Refund does not rewrite these historical counts. |
| Immutable financial snapshots | Order/item records capture product identity/name/category, currency, source and converted unit amounts, exchange-rate details, coupon discount, VAT, and totals. Later catalogue/rate/coupon changes do not recalculate existing orders. |
| Idempotency | Mutations require an idempotency key scoped to the customer/resource. The server stores a normalized request hash; an equivalent replay returns the persisted result, while reuse with a changed payload conflicts. Each distinct payment outcome/attempt uses its own key. |
| Outbox delivery | The event is committed atomically with the business mutation. Workers use leases and bounded exponential retry, with a finite attempt count and terminal failure state. External notification delivery is at-least-once; exactly-once email is not claimed. |
| Zero-value orders | Zero is a valid direct price; discount and tax calculations still use integer arithmetic. A successful simulated payment records the persisted order amount, including zero. |

## Idempotency details

- `POST /api/orders`: scoped to customer and key; hash covers normalized email, merged/sorted product quantities, and normalized coupon code. A replay returns the original order and snapshot without rechecking mutable stock or current catalogue values.
- `POST /api/orders/:id/payments`: scoped to order and key; a replay with the same outcome returns the stored attempt; a changed outcome conflicts. A new key represents a new attempt.
- `POST /api/orders/:id/refund`: one refund per order; replaying its key returns the persisted refund, and a different key cannot create a second refund.
- `POST /api/backorder-requests`: scoped to customer and key; hash covers normalized email/product, quantity, and normalized comment. A matching replay does not duplicate the request or outbox event.

The browser stores pending operation keys in `sessionStorage` to reuse them after ambiguous network failures or page refresh within the same tab/session. Browser storage is not a substitute for server idempotency and does not provide cross-device replay.
