-- CreateEnum
CREATE TYPE "Country" AS ENUM ('GB', 'IE');

-- CreateEnum
CREATE TYPE "Currency" AS ENUM ('GBP', 'EUR');

-- CreateEnum
CREATE TYPE "ProductCategory" AS ENUM ('furniture', 'electronics');

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('pending', 'completed', 'cancelled', 'refunded');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('pending', 'paid', 'expired', 'refunded');

-- CreateEnum
CREATE TYPE "PaymentAttemptStatus" AS ENUM ('success', 'failed');

-- CreateEnum
CREATE TYPE "PriceSource" AS ENUM ('direct', 'converted');

-- CreateEnum
CREATE TYPE "BackorderStatus" AS ENUM ('pending_review', 'approved', 'rejected', 'cancelled');

-- CreateEnum
CREATE TYPE "OutboxEventType" AS ENUM ('order_paid', 'backorder_request_created');

-- CreateEnum
CREATE TYPE "OutboxStatus" AS ENUM ('pending', 'processing', 'processed', 'failed');

-- CreateTable
CREATE TABLE "customers" (
    "id" UUID NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "delivery_country" "Country" NOT NULL,
    "order_currency" "Currency" NOT NULL,
    "completed_orders_count" INTEGER NOT NULL DEFAULT 0,
    "abandoned_orders_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "products" (
    "id" UUID NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "short_description" TEXT NOT NULL,
    "category" "ProductCategory",
    "in_stock" INTEGER NOT NULL DEFAULT 0,
    "reserved_stock" INTEGER NOT NULL DEFAULT 0,
    "allow_selling_when_out_of_stock" BOOLEAN NOT NULL DEFAULT false,
    "gbp_minor" INTEGER,
    "eur_minor" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "discount_coupons" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "expired" BOOLEAN NOT NULL DEFAULT false,
    "expires_at" TIMESTAMPTZ(3),
    "discount_percentage" INTEGER NOT NULL,
    "category" "ProductCategory",
    "max_uses" INTEGER NOT NULL DEFAULT 1,
    "used_count" INTEGER NOT NULL DEFAULT 0,
    "reserved_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "discount_coupons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exchange_rates" (
    "id" UUID NOT NULL,
    "base_currency" "Currency" NOT NULL,
    "quote_currency" "Currency" NOT NULL,
    "rate" DECIMAL(20,10) NOT NULL,
    "source" VARCHAR(100) NOT NULL,
    "effective_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exchange_rates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orders" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "customer_name" VARCHAR(255) NOT NULL,
    "customer_email" VARCHAR(255) NOT NULL,
    "delivery_country" "Country" NOT NULL,
    "currency" "Currency" NOT NULL,
    "status" "OrderStatus" NOT NULL DEFAULT 'pending',
    "payment_status" "PaymentStatus" NOT NULL DEFAULT 'pending',
    "coupon_id" UUID,
    "coupon_code" VARCHAR(64),
    "subtotal_minor" BIGINT NOT NULL,
    "discount_minor" BIGINT NOT NULL,
    "vat_minor" BIGINT NOT NULL,
    "total_minor" BIGINT NOT NULL,
    "idempotency_key" VARCHAR(255) NOT NULL,
    "request_hash" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "paid_at" TIMESTAMPTZ(3),
    "expired_at" TIMESTAMPTZ(3),
    "refunded_at" TIMESTAMPTZ(3),

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_items" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "product_name" VARCHAR(255) NOT NULL,
    "category" "ProductCategory",
    "quantity" INTEGER NOT NULL,
    "original_currency" "Currency" NOT NULL,
    "original_unit_price_minor" INTEGER NOT NULL,
    "price_source" "PriceSource" NOT NULL,
    "exchange_rate_id" UUID,
    "exchange_rate" DECIMAL(20,10),
    "exchange_rate_effective_at" TIMESTAMPTZ(3),
    "unit_price_minor" BIGINT NOT NULL,
    "subtotal_minor" BIGINT NOT NULL,
    "discount_percentage" INTEGER NOT NULL,
    "discount_minor" BIGINT NOT NULL,
    "vat_rate" INTEGER NOT NULL,
    "vat_minor" BIGINT NOT NULL,
    "total_minor" BIGINT NOT NULL,

    CONSTRAINT "order_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_attempts" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "status" "PaymentAttemptStatus" NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" "Currency" NOT NULL,
    "idempotency_key" VARCHAR(255) NOT NULL,
    "failure_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refunds" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "payment_attempt_id" UUID NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" "Currency" NOT NULL,
    "idempotency_key" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refunds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "backorder_requests" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "product_name" VARCHAR(255) NOT NULL,
    "customer_email" VARCHAR(255) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "comment" VARCHAR(1000),
    "status" "BackorderStatus" NOT NULL DEFAULT 'pending_review',
    "idempotency_key" VARCHAR(255) NOT NULL,
    "request_hash" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "reviewed_at" TIMESTAMPTZ(3),
    "rejection_reason" TEXT,

    CONSTRAINT "backorder_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_events" (
    "id" UUID NOT NULL,
    "event_type" "OutboxEventType" NOT NULL,
    "aggregate_id" UUID NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "OutboxStatus" NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 5,
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_until" TIMESTAMPTZ(3),
    "lock_token" UUID,
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(3),

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "customers_email_key" ON "customers"("email");

-- CreateIndex
CREATE INDEX "products_category_idx" ON "products"("category");

-- CreateIndex
CREATE UNIQUE INDEX "discount_coupons_customer_id_code_key" ON "discount_coupons"("customer_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "exchange_rates_base_currency_quote_currency_effective_at_key" ON "exchange_rates"("base_currency", "quote_currency", "effective_at");

-- CreateIndex
CREATE INDEX "orders_customer_id_created_at_id_idx" ON "orders"("customer_id", "created_at", "id");

-- CreateIndex
CREATE INDEX "orders_created_at_id_idx" ON "orders"("created_at", "id");

-- CreateIndex
CREATE UNIQUE INDEX "orders_customer_id_idempotency_key_key" ON "orders"("customer_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "order_items_product_id_idx" ON "order_items"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "order_items_order_id_product_id_key" ON "order_items"("order_id", "product_id");

-- CreateIndex
CREATE INDEX "payment_attempts_order_id_created_at_idx" ON "payment_attempts"("order_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "payment_attempts_order_id_idempotency_key_key" ON "payment_attempts"("order_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "refunds_order_id_key" ON "refunds"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "refunds_payment_attempt_id_key" ON "refunds"("payment_attempt_id");

-- CreateIndex
CREATE INDEX "backorder_requests_customer_id_created_at_id_idx" ON "backorder_requests"("customer_id", "created_at", "id");

-- CreateIndex
CREATE INDEX "backorder_requests_product_id_idx" ON "backorder_requests"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "backorder_requests_customer_id_idempotency_key_key" ON "backorder_requests"("customer_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_events_event_type_aggregate_id_key" ON "outbox_events"("event_type", "aggregate_id");

-- AddForeignKey
ALTER TABLE "discount_coupons" ADD CONSTRAINT "discount_coupons_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_coupon_id_fkey" FOREIGN KEY ("coupon_id") REFERENCES "discount_coupons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_exchange_rate_id_fkey" FOREIGN KEY ("exchange_rate_id") REFERENCES "exchange_rates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_attempts" ADD CONSTRAINT "payment_attempts_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_payment_attempt_id_fkey" FOREIGN KEY ("payment_attempt_id") REFERENCES "payment_attempts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backorder_requests" ADD CONSTRAINT "backorder_requests_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backorder_requests" ADD CONSTRAINT "backorder_requests_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Additional PostgreSQL constraints and partial indexes.
-- Append once to the generated initial migration, before applying it.
ALTER TABLE customers ADD CONSTRAINT customers_counters_check CHECK (
  completed_orders_count >= 0 AND abandoned_orders_count >= 0
), ADD CONSTRAINT customers_email_normalized CHECK (email = lower(btrim(email)) AND email <> '');

ALTER TABLE products ADD CONSTRAINT products_inventory_check CHECK (
  in_stock >= 0 AND reserved_stock >= 0 AND reserved_stock <= in_stock
), ADD CONSTRAINT products_prices_check CHECK (
  (gbp_minor IS NOT NULL OR eur_minor IS NOT NULL)
  AND (gbp_minor IS NULL OR gbp_minor >= 0)
  AND (eur_minor IS NULL OR eur_minor >= 0)
);

ALTER TABLE discount_coupons ADD CONSTRAINT coupons_usage_check CHECK (
  max_uses > 0 AND used_count >= 0 AND reserved_count >= 0
  AND used_count::bigint + reserved_count::bigint <= max_uses
), ADD CONSTRAINT coupons_percentage_check CHECK (discount_percentage BETWEEN 1 AND 100),
ADD CONSTRAINT coupons_code_normalized CHECK (code = upper(btrim(code)) AND code <> '');

ALTER TABLE exchange_rates ADD CONSTRAINT exchange_rates_valid_check CHECK (
  base_currency <> quote_currency AND rate > 0 AND rate <> 'NaN'::numeric
);

ALTER TABLE orders ADD CONSTRAINT orders_amounts_check CHECK (
  subtotal_minor >= 0 AND discount_minor BETWEEN 0 AND subtotal_minor
  AND vat_minor >= 0 AND total_minor >= 0
  AND total_minor::numeric = subtotal_minor::numeric - discount_minor + vat_minor
), ADD CONSTRAINT orders_expiration_check CHECK (expires_at > created_at),
ADD CONSTRAINT orders_coupon_snapshot_check CHECK ((coupon_id IS NULL) = (coupon_code IS NULL)),
ADD CONSTRAINT orders_status_check CHECK (
  (status = 'pending' AND payment_status = 'pending' AND paid_at IS NULL AND expired_at IS NULL AND refunded_at IS NULL)
  OR (status = 'completed' AND payment_status = 'paid' AND paid_at IS NOT NULL AND expired_at IS NULL AND refunded_at IS NULL)
  OR (status = 'cancelled' AND payment_status = 'expired' AND paid_at IS NULL AND expired_at IS NOT NULL AND refunded_at IS NULL)
  OR (status = 'refunded' AND payment_status = 'refunded' AND paid_at IS NOT NULL AND expired_at IS NULL AND refunded_at IS NOT NULL)
);

ALTER TABLE order_items ADD CONSTRAINT order_items_amounts_check CHECK (
  quantity > 0 AND original_unit_price_minor >= 0 AND unit_price_minor >= 0
  AND subtotal_minor >= 0 AND subtotal_minor::numeric = unit_price_minor::numeric * quantity
  AND discount_percentage BETWEEN 0 AND 100 AND discount_minor BETWEEN 0 AND subtotal_minor
  AND vat_rate BETWEEN 0 AND 100 AND vat_minor >= 0 AND total_minor >= 0
  AND total_minor::numeric = subtotal_minor::numeric - discount_minor + vat_minor
), ADD CONSTRAINT order_items_rate_check CHECK (
  (price_source = 'direct' AND exchange_rate_id IS NULL AND exchange_rate IS NULL AND exchange_rate_effective_at IS NULL AND unit_price_minor = original_unit_price_minor)
  OR (price_source = 'converted' AND exchange_rate_id IS NOT NULL AND exchange_rate IS NOT NULL AND exchange_rate > 0 AND exchange_rate <> 'NaN'::numeric AND exchange_rate_effective_at IS NOT NULL)
);

ALTER TABLE payment_attempts ADD CONSTRAINT payment_attempts_amount_check CHECK (amount_minor >= 0);
ALTER TABLE refunds ADD CONSTRAINT refunds_amount_check CHECK (amount_minor >= 0);
ALTER TABLE backorder_requests ADD CONSTRAINT backorder_quantity_check CHECK (quantity > 0);

ALTER TABLE outbox_events ADD CONSTRAINT outbox_attempts_check CHECK (
  max_attempts > 0 AND attempts BETWEEN 0 AND max_attempts
), ADD CONSTRAINT outbox_lease_check CHECK (
  (status = 'processing' AND locked_until IS NOT NULL AND lock_token IS NOT NULL)
  OR (status <> 'processing' AND locked_until IS NULL AND lock_token IS NULL)
), ADD CONSTRAINT outbox_processed_check CHECK (
  (status = 'processed') = (processed_at IS NOT NULL)
);

CREATE UNIQUE INDEX one_successful_payment ON payment_attempts (order_id) WHERE status = 'success';
CREATE INDEX orders_expiration_idx ON orders (expires_at, id) WHERE payment_status = 'pending';
CREATE INDEX outbox_pending_idx ON outbox_events (next_attempt_at, id) WHERE status = 'pending';
CREATE INDEX outbox_expired_lease_idx ON outbox_events (locked_until, id) WHERE status = 'processing';
