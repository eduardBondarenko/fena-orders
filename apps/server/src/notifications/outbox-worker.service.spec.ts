import { ConfigService } from '@nestjs/config';
import { OutboxNotificationService } from './outbox-notification.service.js';
import { OutboxWorkerService } from './outbox-worker.service.js';

describe('OutboxWorkerService', () => {
  it('prevents overlapping polling iterations and polls immediately at startup', async () => {
    let resolveDelivery: (() => void) | undefined;
    const delivery = new Promise<void>((resolve) => {
      resolveDelivery = resolve;
    });
    const notifications = {
      processNext: vi.fn().mockImplementationOnce(() => delivery).mockResolvedValue(false),
    };
    const worker = new OutboxWorkerService(
      { get: vi.fn() } as unknown as ConfigService,
      notifications as unknown as OutboxNotificationService,
    );

    worker.start(60_000);
    await Promise.resolve();
    expect(notifications.processNext).toHaveBeenCalledTimes(1);
    const polls = [worker.poll(), worker.poll()];
    expect(notifications.processNext).toHaveBeenCalledTimes(1);

    let stopCompleted = false;
    const stopping = worker.stop().then(() => {
      stopCompleted = true;
    });
    await Promise.resolve();
    expect(stopCompleted).toBe(false);
    resolveDelivery?.();
    await Promise.all([...polls, stopping]);
    expect(stopCompleted).toBe(true);
    expect(notifications.processNext).toHaveBeenCalledTimes(1);
  });

  it('validates poll interval and continues after recoverable errors', async () => {
    const config = {
      get: vi.fn().mockReturnValue('0'),
    };
    const notifications = {
      processNext: vi.fn()
        .mockRejectedValueOnce(new Error('database unavailable'))
        .mockResolvedValueOnce(false),
    };
    const worker = new OutboxWorkerService(
      config as unknown as ConfigService,
      notifications as unknown as OutboxNotificationService,
    );
    expect(() => worker.start()).toThrow('OUTBOX_POLL_INTERVAL_MS');
    await worker.poll();
    await worker.poll();
    expect(notifications.processNext).toHaveBeenCalledTimes(3);
    await worker.stop();
  });
});
