export type Currency = 'GBP' | 'EUR';

export type Country = 'GB' | 'IE';

export type ProductCategory = 'furniture' | 'electronics';

export type ProductAvailability =
  | 'in_stock'
  | 'backorder_available'
  | 'out_of_stock';

export interface PriceList {
  gbpMinor: number | null;
  eurMinor: number | null;
}

export interface CustomerLookupRequest {
  email: string;
}

export interface CustomerLookupResponse {
  name: string;
  email: string;
  deliveryCountry: Country;
  orderCurrency: Currency;
}

export interface ProductResponse {
  id: string;
  name: string;
  shortDescription: string;
  category: ProductCategory | null;
  inStock: number;
  reservedStock: number;
  availableStock: number;
  allowSellingWhenOutOfStock: boolean;
  availability: ProductAvailability;
  priceList: PriceList;
}

export type PriceSource = 'direct' | 'converted';

export type BusinessErrorCode =
  | 'invalid_request'
  | 'customer_not_found'
  | 'product_not_found'
  | 'coupon_invalid'
  | 'insufficient_stock'
  | 'product_unavailable'
  | 'price_unavailable'
  | 'exchange_rate_unavailable'
  | 'amount_out_of_range'
  | 'idempotency_conflict'
  | 'order_terminal'
  | 'order_expired'
  | 'order_not_found'
  | 'refund_not_allowed'
  | 'refund_already_exists'
  | 'inventory_limit_exceeded'
  | 'backorder_not_allowed'
  | 'product_available'
  | 'backorder_availability_changed'
  | 'backorder_not_found'
  | 'transaction_failed';

export interface OrderQuoteItemRequest {
  productId: string;
  quantity: number;
}

export interface OrderQuoteRequest {
  email: string;
  items: OrderQuoteItemRequest[];
  couponCode?: string;
}

export interface OrderTotals {
  subtotalMinor: string;
  discountMinor: string;
  vatMinor: string;
  totalMinor: string;
}

export interface OrderQuoteItemResponse {
  productId: string;
  productName: string;
  category: ProductCategory | null;
  quantity: number;
  currency: Currency;
  originalCurrency: Currency;
  originalUnitPriceMinor: string;
  priceSource: PriceSource;
  exchangeRateId: string | null;
  exchangeRate: string | null;
  exchangeRateEffectiveAt: string | null;
  unitPriceMinor: string;
  subtotalMinor: string;
  discountPercentage: number;
  discountMinor: string;
  vatRate: number;
  vatMinor: string;
  totalMinor: string;
}

export interface OrderQuoteResponse {
  deliveryCountry: Country;
  currency: Currency;
  couponCode: string | null;
  calculatedAt: string;
  items: OrderQuoteItemResponse[];
  totals: OrderTotals;
}

export type OrderStatus = 'pending' | 'completed' | 'cancelled' | 'refunded';

export type PaymentStatus = 'pending' | 'paid' | 'expired' | 'refunded';

export interface CreateOrderRequest extends OrderQuoteRequest {}

export interface OrderItemResponse extends OrderQuoteItemResponse {}

export interface OrderResponse {
  id: string;
  customerName: string;
  customerEmail: string;
  deliveryCountry: Country;
  currency: Currency;
  couponCode: string | null;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  createdAt: string;
  expiresAt: string;
  paymentAttempts: PaymentAttemptResponse[];
  paidAt: string | null;
  expiredAt: string | null;
  refundedAt: string | null;
  refund: RefundResponse | null;
  items: OrderItemResponse[];
  totals: OrderTotals;
}

export interface RefundResponse {
  id: string;
  orderId: string;
  paymentAttemptId: string;
  amountMinor: string;
  currency: Currency;
  createdAt: string;
}

export interface RefundResultResponse {
  refund: RefundResponse;
  order: OrderResponse;
}

export type BackorderStatus =
  | 'pending_review'
  | 'approved'
  | 'rejected'
  | 'cancelled';

export interface CreateBackorderRequest {
  email: string;
  productId: string;
  quantity: number;
  comment?: string;
}

export interface BackorderResponse {
  id: string;
  customerEmail: string;
  productId: string;
  productName: string;
  quantity: number;
  comment: string | null;
  status: BackorderStatus;
  createdAt: string;
  updatedAt: string;
}

export interface BackorderListResponse {
  items: BackorderResponse[];
  page: number;
  limit: number;
  total: number;
}

export type PaymentOutcome = 'success' | 'failure';

export type PaymentAttemptStatus = 'success' | 'failed';

export interface CreatePaymentRequest {
  outcome: PaymentOutcome;
}

export interface PaymentAttemptResponse {
  id: string;
  status: PaymentAttemptStatus;
  amountMinor: string;
  currency: Currency;
  failureReason: string | null;
  createdAt: string;
}

export interface PaymentResponse {
  paymentAttempt: PaymentAttemptResponse;
  order: OrderResponse;
}

export interface OrderSummaryResponse {
  id: string;
  customerName: string;
  currency: Currency;
  subtotalMinor: string;
  discountMinor: string;
  vatMinor: string;
  totalMinor: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  createdAt: string;
  expiresAt: string;
}

export interface OrderListResponse {
  items: OrderSummaryResponse[];
  page: number;
  limit: number;
  total: number;
}
