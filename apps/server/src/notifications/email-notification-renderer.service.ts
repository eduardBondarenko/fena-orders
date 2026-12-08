import { Injectable } from '@nestjs/common';
import { PermanentNotificationError } from './email-sender.js';

export interface RenderedNotification {
  template: string;
  to: string;
  subject: string;
  text: string;
}

interface OrderPaidPayload {
  orderId: string;
  customerName: string;
  customerEmail: string;
  currency: 'GBP' | 'EUR';
  items: Array<{
    productName: string;
    quantity: number;
    unitPriceMinor: string;
    subtotalMinor: string;
    discountMinor: string;
    vatMinor: string;
    totalMinor: string;
  }>;
  totals: {
    subtotalMinor: string;
    discountMinor: string;
    vatMinor: string;
    totalMinor: string;
  };
  paidAt: string;
}

interface BackorderPayload {
  backorderRequestId: string;
  customerName: string;
  customerEmail: string;
  productName: string;
  quantity: number;
  createdAt: string;
  notification: {
    received: true;
    availabilityUnderReview: true;
    responseTimeBusinessDays: { minimum: 2; maximum: 3 };
    paymentTaken: false;
    guarantees: {
      availability: false;
      price: false;
      delivery: false;
    };
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isEmail(value: unknown): value is string {
  return (
    isNonEmptyString(value) &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
  );
}

function isUuid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    )
  );
}

function isIsoDate(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    !Number.isNaN(Date.parse(value))
  );
}

function isMinorAmount(value: unknown): value is string {
  return typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value);
}

function isOrderPaidPayload(value: unknown): value is OrderPaidPayload {
  if (!isRecord(value) || !isRecord(value.totals) || !Array.isArray(value.items)) {
    return false;
  }
  const { totals, items } = value;
  if (
    !isUuid(value.orderId) ||
    !isNonEmptyString(value.customerName) ||
    !isEmail(value.customerEmail) ||
    (value.currency !== 'GBP' && value.currency !== 'EUR') ||
    !isIsoDate(value.paidAt) ||
    !['subtotalMinor', 'discountMinor', 'vatMinor', 'totalMinor'].every(
      (key) => isMinorAmount(totals[key]),
    ) ||
    items.length === 0 ||
    !items.every(
      (item: unknown) =>
        isRecord(item) &&
        isNonEmptyString(item.productName) &&
        Number.isSafeInteger(item.quantity) &&
        typeof item.quantity === 'number' &&
        item.quantity > 0 &&
        isMinorAmount(item.unitPriceMinor) &&
        isMinorAmount(item.subtotalMinor) &&
        isMinorAmount(item.discountMinor) &&
        isMinorAmount(item.vatMinor) &&
        isMinorAmount(item.totalMinor),
    )
  ) {
    return false;
  }
  return true;
}

function isBackorderPayload(value: unknown): value is BackorderPayload {
  if (!isRecord(value) || !isRecord(value.notification)) return false;
  const notification = value.notification;
  const responseTime = notification.responseTimeBusinessDays;
  const guarantees = notification.guarantees;
  if (
    !isRecord(responseTime) ||
    !isRecord(guarantees) ||
    !isUuid(value.backorderRequestId) ||
    !isNonEmptyString(value.customerName) ||
    !isEmail(value.customerEmail) ||
    !isNonEmptyString(value.productName) ||
    !Number.isSafeInteger(value.quantity) ||
    typeof value.quantity !== 'number' ||
    value.quantity <= 0 ||
    !isIsoDate(value.createdAt) ||
    notification.received !== true ||
    notification.availabilityUnderReview !== true ||
    responseTime.minimum !== 2 ||
    responseTime.maximum !== 3 ||
    notification.paymentTaken !== false ||
    guarantees.availability !== false ||
    guarantees.price !== false ||
    guarantees.delivery !== false
  ) {
    return false;
  }
  return true;
}

function formatMinorAmount(minorAmount: string, currency: 'GBP' | 'EUR'): string {
  const amount = BigInt(minorAmount);
  const whole = amount / 100n;
  const fraction = (amount % 100n).toString().padStart(2, '0');
  return `${currency} ${whole}.${fraction}`;
}

@Injectable()
export class EmailNotificationRenderer {
  render(
    eventType: string,
    payload: unknown,
  ): RenderedNotification {
    if (eventType === 'ORDER_PAID' || eventType === 'order_paid') {
      if (!isOrderPaidPayload(payload)) {
        throw new PermanentNotificationError('Invalid ORDER_PAID payload');
      }
      return this.renderOrderPaid(payload);
    }

    if (
      eventType === 'BACKORDER_REQUEST_CREATED' ||
      eventType === 'backorder_request_created'
    ) {
      if (!isBackorderPayload(payload)) {
        throw new PermanentNotificationError(
          'Invalid BACKORDER_REQUEST_CREATED payload',
        );
      }
      return this.renderBackorder(payload);
    }

    throw new PermanentNotificationError('Unsupported outbox event type');
  }

  private renderOrderPaid(order: OrderPaidPayload): RenderedNotification {
    const itemLines = order.items
      .map((item) => `- ${item.productName} x ${item.quantity}`)
      .join('\n');
    const totals = order.totals;
    return {
      template: 'order_paid_confirmation',
      to: order.customerEmail,
      subject: `Payment confirmed for order ${order.orderId}`,
      text: [
        `Hello ${order.customerName},`,
        '',
        `Your payment for order ${order.orderId} was successful.`,
        'Order items:',
        itemLines,
        '',
        `Subtotal: ${formatMinorAmount(totals.subtotalMinor, order.currency)}`,
        `Discount: ${formatMinorAmount(totals.discountMinor, order.currency)}`,
        `VAT: ${formatMinorAmount(totals.vatMinor, order.currency)}`,
        `Final paid amount: ${formatMinorAmount(totals.totalMinor, order.currency)}`,
        `Payment confirmed at: ${new Date(order.paidAt).toISOString()}`,
      ].join('\n'),
    };
  }

  private renderBackorder(
    backorder: BackorderPayload,
  ): RenderedNotification {
    return {
      template: 'backorder_request_confirmation',
      to: backorder.customerEmail,
      subject: `Backorder request ${backorder.backorderRequestId} received`,
      text: [
        `Hello ${backorder.customerName},`,
        '',
        `We received backorder request ${backorder.backorderRequestId}.`,
        `Product: ${backorder.productName}`,
        `Requested quantity: ${backorder.quantity}`,
        'Your request is under review. We expect to respond within 2-3 business days.',
        'No payment was taken.',
        'Availability, price, and delivery are not guaranteed.',
      ].join('\n'),
    };
  }
}

export { formatMinorAmount };
