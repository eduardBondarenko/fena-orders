import { readFileSync } from 'node:fs';
import { Client } from 'pg';
import { expect, test, type Page } from '@playwright/test';

interface BrowserFixtures {
  email: string;
  euroEmail: string;
  couponCode: string;
  products: Record<string, { id: string; name: string }>;
}

const fixturesPath = process.env.BROWSER_TEST_FIXTURES_FILE;
const databaseUrl = process.env.BROWSER_TEST_DATABASE_URL;
if (!fixturesPath || !databaseUrl) {
  throw new Error('Browser test fixtures and isolated database are required.');
}
const fixtures = JSON.parse(readFileSync(fixturesPath, 'utf8')) as BrowserFixtures;
const database = new Client({ connectionString: databaseUrl });
const browserErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  page.on('console', (message) => {
    if (message.type() === 'error') browserErrors.push(message.text());
  });
  page.on('pageerror', (error) => browserErrors.push(error.message));
  page.on('response', (response) => {
    if (response.status() >= 500) {
      browserErrors.push(`${response.status()} ${response.url()}`);
    }
  });
});

test.afterEach(() => {
  const unexpected = browserErrors.splice(0);
  expect(unexpected, 'Unexpected browser console, runtime, or server error').toEqual([]);
});

test.beforeAll(async () => {
  await database.connect();
});

test.afterAll(async () => {
  await database.end();
});

async function createOrderFromCheckout(
  page: Page,
  product: { id: string; name: string },
  email = fixtures.email,
  couponCode?: string,
): Promise<string> {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: product.name })).toBeVisible();
  const productCard = page.getByRole('article', { name: product.name });
  await productCard.getByRole('button', { name: 'Add to cart' }).click();
  await page.getByRole('link', { name: /Cart, 1 items/ }).click();
  await page.getByRole('link', { name: 'Continue to checkout' }).click();
  await page.getByRole('textbox', { name: 'Customer email' }).fill(email);
  await page.getByRole('button', { name: 'Look up customer' }).click();
  await expect(page.getByText(email === fixtures.email ? /Browser Test/ : /Browser Euro/)).toBeVisible();

  if (couponCode) {
    await page.getByRole('textbox', { name: 'Coupon code' }).fill(couponCode);
    await expect(page.getByText(/Discount £10\.00/)).toBeVisible();
  }

  await expect(page.getByRole('heading', { name: 'Server quote' })).toBeVisible();
  const placeOrder = page.getByRole('button', { name: 'Place order' });
  await expect(placeOrder).toBeEnabled();
  const orderResponse = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname === '/api/orders',
  );
  await placeOrder.click();
  const response = await orderResponse;
  expect(response.status()).toBe(201);
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]+$/i);
  return new URL(page.url()).pathname.split('/').at(-1)!;
}

async function paymentAttempt(orderId: string) {
  const result = await database.query<{
    status: string;
    expires_at: Date;
    payment_status: string;
  }>(
    'SELECT status::text, payment_status::text, expires_at FROM orders WHERE id = $1::uuid',
    [orderId],
  );
  return result.rows[0];
}

async function expectNoOverflow(page: Page) {
  const dimensions = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }));
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth + 1);
}

test('purchases an item with an eligible coupon and processes the paid event', async ({
  page,
}) => {
  const orderId = await createOrderFromCheckout(
    page,
    fixtures.products.purchase,
    fixtures.email,
    fixtures.couponCode,
  );
  await expect(page.getByText('Order placed. Review the persisted order total')).toBeVisible();
  await expect(page.getByText('£108.00', { exact: true })).toHaveCount(2);
  await page.getByRole('button', { name: 'Simulate successful payment' }).click();
  await expect(page.getByText('Payment confirmed for £108.00')).toBeVisible();
  await expect(page.getByText('completed', { exact: true })).toBeVisible();
  await expect(page.getByText('paid', { exact: true })).toBeVisible();

  await page.getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'Orders', exact: true }).click();
  const orderCard = page.getByRole('article', { name: `Order ${orderId}` });
  await expect(orderCard).toBeVisible();
  await orderCard.getByRole('link', { name: 'View order' }).click();
  await expect(page).toHaveURL(new RegExp(`/orders/${orderId}$`));
  await expect(page.getByRole('heading', { name: orderId })).toBeVisible();
  await expect(page.getByText('completed', { exact: true })).toBeVisible();

  await expect
    .poll(
      async () => {
        const result = await database.query<{ status: string }>(
          `SELECT status::text FROM outbox_events
           WHERE aggregate_id = $1::uuid AND event_type = 'order_paid'`,
          [orderId],
        );
        return result.rows[0]?.status;
      },
      { timeout: 15_000 },
    )
    .toBe('processed');
});

test('keeps the original deadline after a failed payment and permits a new successful attempt', async ({
  page,
}) => {
  const orderId = await createOrderFromCheckout(page, fixtures.products.retry);
  const original = await paymentAttempt(orderId);
  expect(original?.payment_status).toBe('pending');
  await page.getByRole('button', { name: 'Simulate failed payment' }).click();
  await expect(page.getByText('The simulated payment failed.')).toBeVisible();
  await expect(page.getByText('pending', { exact: true })).toHaveCount(2);
  const afterFailure = await paymentAttempt(orderId);
  expect(afterFailure?.expires_at.getTime()).toBe(original?.expires_at.getTime());
  const failedAttempts = await database.query<{ status: string }>(
    `SELECT status::text FROM payment_attempts WHERE order_id = $1::uuid`,
    [orderId],
  );
  expect(failedAttempts.rows.map((row) => row.status)).toEqual(['failed']);

  await page.getByRole('button', { name: 'Simulate successful payment' }).click();
  await expect(page.getByText('Payment confirmed')).toBeVisible();
  await expect(page.getByText('completed', { exact: true })).toBeVisible();
  const attempts = await database.query<{ status: string }>(
    `SELECT status::text FROM payment_attempts
     WHERE order_id = $1::uuid ORDER BY created_at`,
    [orderId],
  );
  expect(attempts.rows.map((row) => row.status)).toEqual(['failed', 'success']);
});

test('confirms a full refund and restores the physical inventory', async ({ page }) => {
  const orderId = await createOrderFromCheckout(page, fixtures.products.refund);
  await page.getByRole('button', { name: 'Simulate successful payment' }).click();
  await expect(page.getByText('Payment confirmed')).toBeVisible();
  await page.getByRole('button', { name: 'Request full refund' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(/original amount/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Confirm refund' }).click();
  await expect(page.getByText(/Full refund recorded/)).toBeVisible();
  await expect(page.getByText('refunded', { exact: true })).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Request full refund' })).toHaveCount(0);

  const result = await database.query<{
    in_stock: number;
    reserved_stock: number;
    refund_amount: string;
    refund_currency: string;
    order_total: string;
  }>(
    `SELECT p.in_stock, p.reserved_stock,
       r.amount_minor::text AS refund_amount, r.currency::text AS refund_currency,
       o.total_minor::text AS order_total
     FROM orders o
     JOIN order_items oi ON oi.order_id = o.id
     JOIN products p ON p.id = oi.product_id
     JOIN refunds r ON r.order_id = o.id
     WHERE o.id = $1::uuid`,
    [orderId],
  );
  expect(result.rows[0]).toMatchObject({
    in_stock: 3,
    reserved_stock: 0,
    refund_amount: '14814',
    refund_currency: 'GBP',
    order_total: '14814',
  });
});

test('submits a backorder request without creating an order or payment', async ({ page }) => {
  const countsBefore = await database.query<{ orders: string; payments: string }>(
    `SELECT
       (SELECT count(*)::text FROM orders WHERE customer_email = $1) AS orders,
       (SELECT count(*)::text FROM payment_attempts pa
        JOIN orders o ON o.id = pa.order_id WHERE o.customer_email = $1) AS payments`,
    [fixtures.email],
  );
  await page.goto('/');
  const productCard = page.getByRole('article', {
    name: fixtures.products.backorder.name,
  });
  await expect(productCard).toBeVisible();
  await productCard.getByRole('button', { name: 'Request backorder' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: 'Customer email' }).fill(fixtures.email);
  await dialog.getByRole('spinbutton', { name: 'Requested quantity' }).fill('2');
  await dialog.getByRole('textbox', { name: 'Comment (optional)' }).fill('Please let me know when available.');
  await dialog.getByRole('button', { name: 'Send request' }).click();
  await expect(dialog.getByText(/is under review/)).toBeVisible();
  const requestId = (await dialog.getByText(/Request [0-9a-f-]+ is under review/).textContent())
    ?.match(/[0-9a-f-]{36}/i)?.[0];
  expect(requestId).toBeTruthy();
  await dialog.getByRole('link', { name: 'View request' }).click();
  await expect(page).toHaveURL(new RegExp(`/backorders/${requestId}$`));
  await expect(page.getByText('pending review').first()).toBeVisible();
  await page.getByRole('link', { name: 'Backorder requests', exact: true }).click();
  const requestCard = page.getByRole('article', { name: `Backorder request ${requestId}` });
  await expect(requestCard).toBeVisible();
  await expect(requestCard.getByText('pending review')).toBeVisible();
  await expect
    .poll(
      async () => {
        const result = await database.query<{ status: string }>(
          `SELECT status::text FROM outbox_events
           WHERE aggregate_id = $1::uuid AND event_type = 'backorder_request_created'`,
          [requestId],
        );
        return result.rows[0]?.status;
      },
      { timeout: 15_000 },
    )
    .toBe('processed');

  const countsAfter = await database.query<{ orders: string; payments: string }>(
    `SELECT
       (SELECT count(*)::text FROM orders WHERE customer_email = $1) AS orders,
       (SELECT count(*)::text FROM payment_attempts pa
        JOIN orders o ON o.id = pa.order_id WHERE o.customer_email = $1) AS payments`,
    [fixtures.email],
  );
  expect(countsAfter.rows[0]).toEqual(countsBefore.rows[0]);
});

test('the standalone worker expires overdue orders and releases reservations', async ({
  page,
}) => {
  const orderId = await createOrderFromCheckout(page, fixtures.products.expiration);
  const before = await paymentAttempt(orderId);
  expect(before?.payment_status).toBe('pending');

  await database.query(
    `UPDATE orders
     SET created_at = clock_timestamp() - interval '2 minutes',
         expires_at = clock_timestamp() - interval '1 second'
     WHERE id = $1::uuid`,
    [orderId],
  );
  await expect
    .poll(async () => (await paymentAttempt(orderId))?.payment_status, {
      timeout: 10_000,
      intervals: [100, 250, 500],
    })
    .toBe('expired');

  await page.goto('/');
  await page.goto(`/orders/${orderId}`);
  await expect(page.getByText('expired', { exact: true })).toBeVisible();
  await expect(page.getByText('Payment actions are unavailable for this order state.')).toBeVisible();
  await expect(page.getByRole('button', { name: /Simulate (successful|failed) payment/ })).toHaveCount(0);
  const product = await database.query<{ reserved_stock: number; in_stock: number }>(
    'SELECT reserved_stock, in_stock FROM products WHERE id = $1::uuid',
    [fixtures.products.expiration.id],
  );
  expect(product.rows[0]).toEqual({ reserved_stock: 0, in_stock: 2 });
});

test('quotes and purchases a missing EUR price using the stored exchange rate', async ({
  page,
}) => {
  const orderId = await createOrderFromCheckout(
    page,
    fixtures.products.conversion,
    fixtures.euroEmail,
  );
  await expect(page.getByText(/converted from GBP at 1\.17/)).toBeVisible();
  const result = await database.query<{
    price_source: string;
    original_currency: string;
    exchange_rate: string;
    exchange_rate_id: string | null;
  }>(
    `SELECT price_source::text, original_currency::text,
       exchange_rate::text, exchange_rate_id
     FROM order_items WHERE order_id = $1::uuid`,
    [orderId],
  );
  expect(result.rows[0]).toMatchObject({
    price_source: 'converted',
    original_currency: 'GBP',
    exchange_rate: '1.1700000000',
  });
  expect(result.rows[0]?.exchange_rate_id).toBeTruthy();
});

test('keeps catalogue, cart, checkout, orders, details and backorder form usable responsively', async ({
  page,
}) => {
  const orderId = await createOrderFromCheckout(page, fixtures.products.purchase);
  const viewports = [
    { width: 375, height: 812 },
    { width: 768, height: 900 },
    { width: 1440, height: 900 },
  ];
  const checkResponsive = async () => {
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      await expectNoOverflow(page);
    }
  };

  await page.goto('/');
  await expect(page.getByRole('heading', { name: fixtures.products.purchase.name })).toBeVisible();
  await page.getByRole('article', { name: fixtures.products.purchase.name })
    .getByRole('button', { name: 'Add to cart' }).click();
  await checkResponsive();

  await page.getByRole('link', { name: /Cart, 1 items/ }).click();
  await expect(page.getByRole('heading', { name: 'Your cart' })).toBeVisible();
  await checkResponsive();
  await page.getByRole('link', { name: 'Continue to checkout' }).click();
  await expect(page.getByRole('textbox', { name: 'Customer email' })).toBeVisible();
  await checkResponsive();

  await page.goto('/orders');
  await expect(page.getByRole('heading', { name: 'Orders' })).toBeVisible();
  await expect(page.getByRole('article', { name: `Order ${orderId}` })).toBeVisible();
  await checkResponsive();
  await page.goto(`/orders/${orderId}`);
  await expect(page.getByRole('heading', { name: orderId })).toBeVisible();
  await checkResponsive();

  await page.goto('/backorders');
  await expect(page.getByRole('heading', { name: 'Backorder requests' })).toBeVisible();
  await checkResponsive();
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Request backorder' }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Request backorder' }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await checkResponsive();
  await page.setViewportSize(viewports[0]);
  await page.keyboard.press('Tab');
  await expect(page.locator(':focus')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Customer email' })).toBeVisible();
  await expect(page.getByRole('spinbutton', { name: 'Requested quantity' })).toBeVisible();
});
