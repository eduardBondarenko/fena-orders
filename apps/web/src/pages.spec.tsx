import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App.js';
import { useCartStore } from './features/cart/cart-store.js';

const productId = '00000000-0000-4000-8000-000000000101';
const orderId = '00000000-0000-4000-8000-000000000201';
const backorderId = '00000000-0000-4000-8000-000000000301';

const inStockProduct = {
  id: productId,
  name: 'Oak desk',
  shortDescription: 'A practical desk.',
  category: 'furniture',
  inStock: 5,
  reservedStock: 0,
  availableStock: 5,
  allowSellingWhenOutOfStock: false,
  availability: 'in_stock',
  priceList: { gbpMinor: 12000, eurMinor: 14000 },
};

const backorderProduct = {
  ...inStockProduct,
  id: '00000000-0000-4000-8000-000000000102',
  name: 'Reading lamp',
  availability: 'backorder_available',
  inStock: 0,
  availableStock: 0,
  allowSellingWhenOutOfStock: true,
};

const outOfStockProduct = {
  ...inStockProduct,
  id: '00000000-0000-4000-8000-000000000103',
  name: 'Side table',
  availability: 'out_of_stock',
  inStock: 0,
  availableStock: 0,
};

const customer = {
  name: 'John Smith',
  email: 'john@example.com',
  deliveryCountry: 'GB',
  orderCurrency: 'GBP',
};

const quote = {
  deliveryCountry: 'GB',
  currency: 'GBP',
  couponCode: null,
  calculatedAt: new Date().toISOString(),
  items: [
    {
      productId,
      productName: 'Oak desk',
      category: 'furniture',
      quantity: 1,
      currency: 'GBP',
      originalCurrency: 'GBP',
      originalUnitPriceMinor: '12000',
      priceSource: 'direct',
      exchangeRateId: null,
      exchangeRate: null,
      exchangeRateEffectiveAt: null,
      unitPriceMinor: '12000',
      subtotalMinor: '12000',
      discountPercentage: 0,
      discountMinor: '0',
      vatRate: 20,
      vatMinor: '2400',
      totalMinor: '14400',
    },
  ],
  totals: {
    subtotalMinor: '12000',
    discountMinor: '0',
    vatMinor: '2400',
    totalMinor: '14400',
  },
};

function order(status: 'pending' | 'completed' | 'refunded' = 'pending') {
  const paid = status === 'completed' || status === 'refunded';
  return {
    id: orderId,
    customerName: customer.name,
    customerEmail: customer.email,
    deliveryCountry: 'GB',
    currency: 'GBP',
    couponCode: null,
    status,
    paymentStatus: status === 'refunded' ? 'refunded' : paid ? 'paid' : 'pending',
    createdAt: '2026-12-08T11:00:00.000Z',
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    paidAt: paid ? '2026-12-08T11:30:00.000Z' : null,
    expiredAt: null,
    refundedAt: status === 'refunded' ? '2026-12-08T12:30:00.000Z' : null,
    refund:
      status === 'refunded'
        ? {
            id: 'refund-id',
            orderId,
            paymentAttemptId: 'attempt-id',
            amountMinor: '14400',
            currency: 'GBP',
            createdAt: '2026-12-08T12:30:00.000Z',
          }
        : null,
    paymentAttempts: paid
      ? [
          {
            id: 'attempt-id',
            status: 'success',
            amountMinor: '14400',
            currency: 'GBP',
            failureReason: null,
            createdAt: '2026-12-08T11:30:00.000Z',
          },
        ]
      : [],
    items: [
      {
        ...quote.items[0],
        productName: 'Oak desk',
        exchangeRateId: null,
        subtotalMinor: '12000',
        totalMinor: '14400',
      },
    ],
    totals: quote.totals,
  };
}

function response(data: unknown, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  });
}

describe('Fena Orders workflows', () => {
  beforeEach(() => {
    useCartStore.getState().clear();
    window.history.replaceState({}, '', '/');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows loading and handles catalogue errors', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        new Promise((resolve) =>
          setTimeout(
            () =>
              resolve({
                ok: false,
                status: 400,
                json: async () => ({ message: 'Catalogue unavailable' }),
              }),
            5,
          ),
        ),
      ),
    );
    render(<App />);
    expect(screen.getByLabelText('Loading content')).toBeInTheDocument();
    expect(await screen.findByText('Catalogue unavailable')).toBeInTheDocument();
  });

  it('shows in-stock, backorder and out-of-stock catalogue actions', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(response([inStockProduct, backorderProduct, outOfStockProduct])),
    );
    render(<App />);

    expect(await screen.findByText('Oak desk')).toBeInTheDocument();
    expect(screen.getAllByText('£120.00')).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Add to cart' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Request backorder' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Out of stock' })).toBeDisabled();
    expect(screen.getAllByText(/Prices exclude VAT/).length).toBeGreaterThan(0);
  });

  it('asks before adding only available units and does not create backorders automatically', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(response([{ ...inStockProduct, availableStock: 2, inStock: 2 }])),
    );
    render(<App />);
    await screen.findByText('Oak desk');
    await user.click(screen.getByRole('button', { name: 'Increase Oak desk quantity' }));
    await user.click(screen.getByRole('button', { name: 'Increase Oak desk quantity' }));
    await user.click(screen.getByRole('button', { name: 'Add to cart' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/Only 2 additional unit/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add available quantity' }));
    expect(useCartStore.getState().lines).toEqual([{ productId, quantity: 2 }]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('lets customers submit an eligible non-binding backorder request', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/products')) return response([backorderProduct]);
      if (String(input).endsWith('/backorder-requests')) {
        expect(init?.headers).toHaveProperty('Idempotency-Key');
        return response({
          id: backorderId,
          customerEmail: customer.email,
          productId: backorderProduct.id,
          productName: backorderProduct.name,
          quantity: 2,
          comment: null,
          status: 'pending_review',
          createdAt: '2026-12-08T12:00:00.000Z',
          updatedAt: '2026-12-08T12:00:00.000Z',
        }, 201);
      }
      return response({ items: [], page: 1, limit: 10, total: 0 });
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);

    await user.click(await screen.findByRole('button', { name: 'Request backorder' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByRole('textbox', { name: 'Customer email' }), customer.email);
    await user.clear(within(dialog).getByRole('spinbutton', { name: 'Requested quantity' }));
    await user.type(within(dialog).getByRole('spinbutton', { name: 'Requested quantity' }), '2');
    await user.click(within(dialog).getByRole('button', { name: 'Send request' }));

    expect(await within(dialog).findByText(new RegExp(backorderId))).toBeInTheDocument();
    expect(within(dialog).getByText(/No payment was taken/)).toBeInTheDocument();
  });

  it('looks up a customer, shows a server quote and creates an order once', async () => {
    const user = userEvent.setup();
    useCartStore.getState().add(productId, 1);
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path.endsWith('/products')) return response([inStockProduct]);
      if (path.endsWith('/customers/lookup')) return response(customer);
      if (path.endsWith('/orders/quote')) return response(quote);
      if (path.endsWith('/orders') && init?.method === 'POST') {
        expect(init.headers).toHaveProperty('Idempotency-Key');
        return response(order(), 201);
      }
      if (path.endsWith(`/orders/${orderId}`)) return response(order());
      return response({ items: [], page: 1, limit: 10, total: 0 });
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);

    await user.click(screen.getByRole('link', { name: 'Cart, 1 items' }));
    await user.click(await screen.findByRole('link', { name: 'Continue to checkout' }));
    await user.type(await screen.findByRole('textbox', { name: 'Customer email' }), customer.email);
    await user.click(screen.getByRole('button', { name: 'Look up customer' }));
    expect(await screen.findByText(/John Smith/)).toBeInTheDocument();
    expect((await screen.findAllByText('£144.00')).length).toBeGreaterThan(0);
    const place = screen.getByRole('button', { name: 'Place order' });
    await user.click(place);
    expect(await screen.findByText(/Order placed/)).toBeInTheDocument();
    expect((await screen.findAllByText(/£144.00/)).length).toBeGreaterThan(0);
    expect(fetchMock.mock.calls.filter(([url, init]) => String(url).endsWith('/orders') && init?.method === 'POST')).toHaveLength(1);
    expect(useCartStore.getState().lines).toEqual([]);
  });

  it('requires a refreshed server quote after the quote becomes stale', async () => {
    const user = userEvent.setup();
    let quoteRequests = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.endsWith('/customers/lookup')) return response(customer);
      if (path.endsWith('/orders/quote')) {
        quoteRequests += 1;
        const calculatedAt =
          quoteRequests === 1
            ? new Date(Date.now() - 60_000).toISOString()
            : new Date().toISOString();
        return response({ ...quote, calculatedAt });
      }
      return response([]);
    });
    vi.stubGlobal('fetch', fetchMock);
    useCartStore.getState().add(productId, 1);
    window.history.replaceState({}, '', '/checkout');
    render(<App />);

    await user.type(
      await screen.findByRole('textbox', { name: 'Customer email' }),
      customer.email,
    );
    await user.click(screen.getByRole('button', { name: 'Look up customer' }));
    expect(await screen.findByText(/This quote is more than 30 seconds old/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Place order' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Refresh quote' }));
    await waitFor(() => {
      expect(quoteRequests).toBe(2);
      expect(screen.getByRole('button', { name: 'Place order' })).toBeEnabled();
    });
  });

  it('retries an ambiguous order with the original payload and key when quote validation fails', async () => {
    const user = userEvent.setup();
    useCartStore.getState().add(productId, 1);
    let quoteRequests = 0;
    let orderRequests = 0;
    const orderPosts: Array<{ body: string | null; key: string | null }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path.endsWith('/products')) return response([inStockProduct]);
      if (path.endsWith('/customers/lookup')) return response(customer);
      if (path.endsWith('/orders/quote')) {
        quoteRequests += 1;
        if (quoteRequests > 1) return response({ message: 'Coupon is invalid' }, 400);
        return response(quote);
      }
      if (path.endsWith('/orders') && init?.method === 'POST') {
        orderRequests += 1;
        const headers = new Headers(init.headers);
        orderPosts.push({
          body: typeof init.body === 'string' ? init.body : null,
          key: headers.get('Idempotency-Key'),
        });
        if (orderRequests === 1) throw new TypeError('Network connection lost');
        return response(order(), 200);
      }
      if (path.endsWith(`/orders/${orderId}`)) return response(order());
      return response({ items: [], page: 1, limit: 10, total: 0 });
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);

    await user.click(screen.getByRole('link', { name: 'Cart, 1 items' }));
    await user.click(await screen.findByRole('link', { name: 'Continue to checkout' }));
    await user.type(await screen.findByRole('textbox', { name: 'Customer email' }), customer.email);
    await user.click(screen.getByRole('button', { name: 'Look up customer' }));
    await screen.findByText(/John Smith/);
    await user.click(await screen.findByRole('button', { name: 'Place order' }));
    await screen.findByText(/Unable to connect to Fena Orders/);

    await user.type(screen.getByRole('textbox', { name: 'Coupon code' }), 'INVALID');
    await waitFor(() => expect(quoteRequests).toBe(2));
    await user.click(screen.getByRole('button', { name: 'Retry same order request' }));

    expect(await screen.findByText(/Order placed/)).toBeInTheDocument();
    expect(orderPosts).toHaveLength(2);
    expect(orderPosts[1]).toEqual(orderPosts[0]);
  });

  it('simulates payment, refreshes the order, and reports the queued notification accurately', async () => {
    const user = userEvent.setup();
    let paymentDone = false;
    window.history.replaceState({}, '', `/orders/${orderId}`);
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.endsWith(`/orders/${orderId}/payments`)) {
        paymentDone = true;
        return response({ paymentAttempt: order('completed').paymentAttempts[0], order: order('completed') }, 201);
      }
      if (path.endsWith(`/orders/${orderId}`)) return response(paymentDone ? order('completed') : order());
      return response({ items: [], page: 1, limit: 10, total: 0 });
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Simulate successful payment' }));
    expect(await screen.findByText(/notification is queued/)).toBeInTheDocument();
    expect(screen.getByText(/No card information is collected/)).toBeInTheDocument();
  });

  it('requires explicit confirmation before full refund', async () => {
    const user = userEvent.setup();
    window.history.replaceState({}, '', `/orders/${orderId}`);
    let refunded = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.endsWith(`/orders/${orderId}/refund`)) {
        refunded = true;
        return response({ refund: order('refunded').refund, order: order('refunded') }, 201);
      }
      if (path.endsWith(`/orders/${orderId}`)) return response(refunded ? order('refunded') : order('completed'));
      return response({ items: [], page: 1, limit: 10, total: 0 });
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Request full refund' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/full refund simulation/i)).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/refund'))).toBe(false);
    await user.click(within(dialog).getByRole('button', { name: 'Confirm refund' }));
    expect(await screen.findByText(/Full refund recorded/)).toBeInTheDocument();
  });

  it('shows paginated order and backorder routes', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const path = String(input);
      if (path.includes('/orders?')) return response({
        items: [{ id: orderId, customerName: customer.name, currency: 'GBP', subtotalMinor: '12000', discountMinor: '0', vatMinor: '2400', totalMinor: '14400', status: 'pending', paymentStatus: 'pending', createdAt: '2026-12-08T11:00:00.000Z', expiresAt: '2026-12-08T14:00:00.000Z' }],
        page: 1, limit: 10, total: 12,
      });
      if (path.includes('/backorder-requests?')) return response({
        items: [{ id: backorderId, customerEmail: customer.email, productId, productName: 'Reading lamp', quantity: 2, comment: null, status: 'pending_review', createdAt: '2026-12-08T12:00:00.000Z', updatedAt: '2026-12-08T12:00:00.000Z' }],
        page: 1, limit: 10, total: 1,
      });
      return response([]);
    });
    vi.stubGlobal('fetch', fetchMock);
    window.history.replaceState({}, '', '/orders');
    const { rerender } = render(<App />);
    expect(await screen.findByText(orderId)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
    window.history.replaceState({}, '', '/backorders');
    fireEvent.popState(window);
    rerender(<App />);
    expect(await screen.findByText(backorderId)).toBeInTheDocument();
  });
});
