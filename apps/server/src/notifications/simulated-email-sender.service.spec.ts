import { ConfigService } from '@nestjs/config';
import { SimulatedEmailSender } from './simulated-email-sender.service.js';
import {
  TemporaryEmailDeliveryError,
  type EmailMessage,
} from './email-sender.js';

describe('SimulatedEmailSender', () => {
  const message: EmailMessage = {
    deliveryId: 'stable-event-id',
    template: 'order_paid_confirmation',
    to: 'john@example.com',
    subject: 'Payment confirmed',
    text: 'Paid.',
    attemptNumber: 1,
  };

  it('fails deterministically for the configured persisted attempt numbers', async () => {
    const config = {
      get: vi.fn((name: string) =>
        name === 'EMAIL_SIMULATED_FAILURES' ? '2' : undefined,
      ),
    };
    const sender = new SimulatedEmailSender(config as unknown as ConfigService);
    await expect(sender.send({ ...message, attemptNumber: 1 })).rejects.toThrow(
      TemporaryEmailDeliveryError,
    );
    await expect(sender.send({ ...message, attemptNumber: 2 })).rejects.toThrow(
      TemporaryEmailDeliveryError,
    );
    await expect(sender.send({ ...message, attemptNumber: 3 })).resolves.toBeUndefined();
  });

  it('rejects invalid failure counts and production preview mode', () => {
    const invalidCount = {
      get: vi.fn((name: string) =>
        name === 'EMAIL_SIMULATED_FAILURES' ? '-1' : undefined,
      ),
    };
    expect(
      () =>
        new SimulatedEmailSender(
          invalidCount as unknown as ConfigService,
        ),
    ).toThrow('EMAIL_SIMULATED_FAILURES');

    const productionPreview = {
      get: vi.fn((name: string) =>
        name === 'EMAIL_PREVIEW'
          ? 'true'
          : name === 'NODE_ENV'
            ? 'production'
            : undefined,
      ),
    };
    expect(
      () =>
        new SimulatedEmailSender(
          productionPreview as unknown as ConfigService,
        ),
    ).toThrow('only available in development');
  });
});
