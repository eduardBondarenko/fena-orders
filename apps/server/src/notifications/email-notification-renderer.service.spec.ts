import { EmailNotificationRenderer } from './email-notification-renderer.service.js';
import { PermanentNotificationError } from './email-sender.js';

describe('EmailNotificationRenderer', () => {
  const renderer = new EmailNotificationRenderer();
  const paidPayload = {
    orderId: '00000000-0000-4000-8000-000000000123',
    customerName: 'John',
    customerEmail: 'john@example.com',
    currency: 'GBP',
    items: [
      {
        productName: 'Desk',
        quantity: 2,
        unitPriceMinor: '12000',
        subtotalMinor: '24000',
        discountMinor: '2400',
        vatMinor: '4320',
        totalMinor: '25920',
      },
    ],
    totals: {
      subtotalMinor: '24000',
      discountMinor: '2400',
      vatMinor: '4320',
      totalMinor: '25920',
    },
    paidAt: '2026-12-08T12:00:00.000Z',
  };

  it('renders order confirmation using exact integer minor-unit formatting', () => {
    const message = renderer.render('ORDER_PAID', {
      ...paidPayload,
      totals: {
        ...paidPayload.totals,
        totalMinor: '900719925474099312345',
      },
    });

    expect(message).toMatchObject({
      template: 'order_paid_confirmation',
      to: 'john@example.com',
      subject: expect.stringContaining('00000000-0000-4000-8000-000000000123'),
    });
    expect(message.text).toContain('Hello John');
    expect(message.text).toContain('Desk x 2');
    expect(message.text).toContain('Subtotal: GBP 240.00');
    expect(message.text).toContain('Discount: GBP 24.00');
    expect(message.text).toContain('VAT: GBP 43.20');
    expect(message.text).toContain(
      'Final paid amount: GBP 9007199254740993123.45',
    );
    expect(message.text).toContain('Payment confirmed at: 2026-12-08T12:00:00.000Z');
    expect(message.text).toContain(
      'payment for order 00000000-0000-4000-8000-000000000123 was successful',
    );
  });

  it('renders backorder confirmation with its non-binding terms', () => {
    const message = renderer.render('BACKORDER_REQUEST_CREATED', {
      backorderRequestId: '00000000-0000-4000-8000-000000000124',
      customerName: 'John',
      customerEmail: 'john@example.com',
      productName: 'Desk',
      quantity: 3,
      createdAt: '2026-12-08T12:00:00.000Z',
      notification: {
        received: true,
        availabilityUnderReview: true,
        responseTimeBusinessDays: { minimum: 2, maximum: 3 },
        paymentTaken: false,
        guarantees: {
          availability: false,
          price: false,
          delivery: false,
        },
      },
    });

    expect(message.template).toBe('backorder_request_confirmation');
    expect(message.text).toContain(
      'We received backorder request 00000000-0000-4000-8000-000000000124',
    );
    expect(message.text).toContain('Product: Desk');
    expect(message.text).toContain('Requested quantity: 3');
    expect(message.text).toContain('under review');
    expect(message.text).toContain('2-3 business days');
    expect(message.text).toContain('No payment was taken');
    expect(message.text).toContain('Availability, price, and delivery are not guaranteed');
  });

  it('marks malformed and unsupported events as permanent failures', () => {
    expect(() => renderer.render('ORDER_PAID', { ...paidPayload, totals: {} })).toThrow(
      PermanentNotificationError,
    );
    expect(() => renderer.render('NOT_SUPPORTED', {})).toThrow(
      PermanentNotificationError,
    );
  });
});
