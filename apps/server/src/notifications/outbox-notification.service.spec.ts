import { OutboxNotificationService } from './outbox-notification.service.js';
import type { EmailSender } from './email-sender.js';
import { TemporaryEmailDeliveryError } from './email-sender.js';
import { EmailNotificationRenderer } from './email-notification-renderer.service.js';
import { OutboxService, type ClaimedOutboxEvent } from './outbox.service.js';

describe('OutboxNotificationService', () => {
  const event: ClaimedOutboxEvent = {
    id: '00000000-0000-4000-8000-000000000001',
    eventType: 'order_paid',
    payload: {
      orderId: '00000000-0000-4000-8000-000000000123',
      customerName: 'John',
      customerEmail: 'john@example.com',
      currency: 'GBP',
      items: [{
        productName: 'Desk',
        quantity: 1,
        unitPriceMinor: '100',
        subtotalMinor: '100',
        discountMinor: '0',
        vatMinor: '20',
        totalMinor: '120',
      }],
      totals: {
        subtotalMinor: '100',
        discountMinor: '0',
        vatMinor: '20',
        totalMinor: '120',
      },
      paidAt: '2026-12-08T12:00:00.000Z',
    },
    attempts: 1,
    maxAttempts: 2,
    lockToken: '00000000-0000-4000-8000-000000000002',
  };

  it('delivers with the event ID as stable delivery identifier and completes', async () => {
    const outbox = {
      claimNext: vi.fn().mockResolvedValue(event),
      complete: vi.fn().mockResolvedValue(true),
      fail: vi.fn(),
    };
    const sender = { send: vi.fn().mockResolvedValue(undefined) };
    const service = new OutboxNotificationService(
      outbox as unknown as OutboxService,
      new EmailNotificationRenderer(),
      sender as unknown as EmailSender,
    );

    await expect(service.processNext()).resolves.toBe(true);
    expect(sender.send).toHaveBeenCalledWith(
      expect.objectContaining({
        deliveryId: event.id,
        template: 'order_paid_confirmation',
        attemptNumber: 1,
      }),
    );
    expect(outbox.complete).toHaveBeenCalledWith(event);
    expect(outbox.fail).not.toHaveBeenCalled();
  });

  it('schedules simulated delivery failures for retry', async () => {
    const outbox = {
      claimNext: vi.fn().mockResolvedValue(event),
      complete: vi.fn(),
      fail: vi.fn().mockResolvedValue({
        updated: true,
        terminal: false,
        delayMs: 5000,
      }),
    };
    const sender = {
      send: vi.fn().mockRejectedValue(new TemporaryEmailDeliveryError()),
    };
    const service = new OutboxNotificationService(
      outbox as unknown as OutboxService,
      new EmailNotificationRenderer(),
      sender as unknown as EmailSender,
    );

    await expect(service.processNext()).resolves.toBe(true);
    expect(outbox.fail).toHaveBeenCalledWith(
      event,
      expect.any(TemporaryEmailDeliveryError),
      false,
    );
    expect(outbox.complete).not.toHaveBeenCalled();
  });

  it('permanently fails invalid event payloads without calling the sender', async () => {
    const malformed = { ...event, payload: {} };
    const outbox = {
      claimNext: vi.fn().mockResolvedValue(malformed),
      complete: vi.fn(),
      fail: vi.fn().mockResolvedValue({
        updated: true,
        terminal: true,
        delayMs: 0,
      }),
    };
    const sender = { send: vi.fn() };
    const service = new OutboxNotificationService(
      outbox as unknown as OutboxService,
      new EmailNotificationRenderer(),
      sender as unknown as EmailSender,
    );

    await expect(service.processNext()).resolves.toBe(true);
    expect(outbox.fail).toHaveBeenCalledWith(
      malformed,
      expect.objectContaining({ name: 'PermanentNotificationError' }),
      true,
    );
    expect(sender.send).not.toHaveBeenCalled();
  });
});
