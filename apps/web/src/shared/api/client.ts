import type {
  BackorderListResponse,
  BackorderResponse,
  CreateBackorderRequest,
  CreateOrderRequest,
  CreatePaymentRequest,
  CustomerLookupRequest,
  CustomerLookupResponse,
  OrderListResponse,
  OrderQuoteRequest,
  OrderQuoteResponse,
  OrderResponse,
  PaymentResponse,
  ProductResponse,
  RefundResultResponse,
} from '@fena/contracts';

const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL?.trim() || '/api'
).replace(/\/+$/, '');

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(
    message: string,
    status: number,
    code?: string,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function request<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST';
    body?: unknown;
    signal?: AbortSignal;
    idempotencyKey?: string;
  } = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method: options.method ?? 'GET',
      signal: options.signal,
      headers: {
        Accept: 'application/json',
        ...(options.body === undefined
          ? {}
          : { 'Content-Type': 'application/json' }),
        ...(options.idempotencyKey
          ? { 'Idempotency-Key': options.idempotencyKey }
          : {}),
      },
      ...(options.body === undefined
        ? {}
        : { body: JSON.stringify(options.body) }),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError('Unable to connect to Fena Orders. Please try again.', 0);
  }

  const data: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const body =
      typeof data === 'object' && data !== null
        ? (data as { message?: unknown; code?: unknown })
        : undefined;
    const message =
      typeof body?.message === 'string'
        ? body.message
        : `Request failed with status ${response.status}`;
    const code = typeof body?.code === 'string' ? body.code : undefined;
    throw new ApiError(message, response.status, code);
  }
  return data as T;
}

export const api = {
  products(signal?: AbortSignal): Promise<ProductResponse[]> {
    return request('/products', { signal });
  },
  product(id: string, signal?: AbortSignal): Promise<ProductResponse> {
    return request(`/products/${encodeURIComponent(id)}`, { signal });
  },
  lookupCustomer(
    body: CustomerLookupRequest,
    signal?: AbortSignal,
  ): Promise<CustomerLookupResponse> {
    return request('/customers/lookup', { method: 'POST', body, signal });
  },
  quote(body: OrderQuoteRequest, signal?: AbortSignal): Promise<OrderQuoteResponse> {
    return request('/orders/quote', { method: 'POST', body, signal });
  },
  createOrder(
    body: CreateOrderRequest,
    idempotencyKey: string,
  ): Promise<OrderResponse> {
    return request('/orders', { method: 'POST', body, idempotencyKey });
  },
  orders(
    page: number,
    limit: number,
    email?: string,
    signal?: AbortSignal,
  ): Promise<OrderListResponse> {
    const query = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (email?.trim()) query.set('email', email.trim());
    return request(`/orders?${query}`, { signal });
  },
  order(id: string, signal?: AbortSignal): Promise<OrderResponse> {
    return request(`/orders/${encodeURIComponent(id)}`, { signal });
  },
  payment(
    id: string,
    body: CreatePaymentRequest,
    idempotencyKey: string,
  ): Promise<PaymentResponse> {
    return request(`/orders/${encodeURIComponent(id)}/payments`, {
      method: 'POST',
      body,
      idempotencyKey,
    });
  },
  refund(id: string, idempotencyKey: string): Promise<RefundResultResponse> {
    return request(`/orders/${encodeURIComponent(id)}/refund`, {
      method: 'POST',
      body: {},
      idempotencyKey,
    });
  },
  createBackorder(
    body: CreateBackorderRequest,
    idempotencyKey: string,
  ): Promise<BackorderResponse> {
    return request('/backorder-requests', {
      method: 'POST',
      body,
      idempotencyKey,
    });
  },
  backorders(
    page: number,
    limit: number,
    email?: string,
    signal?: AbortSignal,
  ): Promise<BackorderListResponse> {
    const query = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (email?.trim()) query.set('email', email.trim());
    return request(`/backorder-requests?${query}`, { signal });
  },
  backorder(id: string, signal?: AbortSignal): Promise<BackorderResponse> {
    return request(`/backorder-requests/${encodeURIComponent(id)}`, { signal });
  },
};

export const apiKeys = {
  products: ['products'] as const,
  orders: ['orders'] as const,
  order: (id: string) => ['orders', id] as const,
  backorders: ['backorders'] as const,
  backorder: (id: string) => ['backorders', id] as const,
};
