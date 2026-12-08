import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service.js';
import { OutboxService, type ClaimedOutboxEvent } from './outbox.service.js';

describe('OutboxService', () => {
  const event: ClaimedOutboxEvent = {
    id: '00000000-0000-4000-8000-000000000001',
    eventType: 'order_paid',
    payload: {},
    attempts: 2,
    maxAttempts: 5,
    lockToken: '00000000-0000-4000-8000-000000000002',
  };

  it('uses the database claim query and returns one locked event', async () => {
    const claimed = { ...event };
    const transaction = {
      $executeRaw: vi.fn().mockResolvedValue(0),
      $queryRaw: vi.fn().mockResolvedValue([claimed]),
    };
    const prisma = {
      $transaction: vi.fn(
        (operation: (tx: typeof transaction) => Promise<unknown>) =>
          operation(transaction),
      ),
    };
    const service = new OutboxService(
      prisma as unknown as PrismaService,
      { get: vi.fn() } as unknown as ConfigService,
    );

    await expect(service.claimNext()).resolves.toEqual(claimed);
    const claimSql = transaction.$queryRaw.mock.calls[0]?.[0] as TemplateStringsArray;
    expect(claimSql.join(' ')).toContain('FOR UPDATE SKIP LOCKED');
    expect(claimSql.join(' ')).toContain('attempts < max_attempts');
    const reapSql = transaction.$executeRaw.mock.calls[0]?.[0] as TemplateStringsArray;
    expect(reapSql.join(' ')).toContain('WITH exhausted AS');
    expect(reapSql.join(' ')).toContain('LIMIT');
    expect(reapSql.join(' ')).toContain('FOR UPDATE SKIP LOCKED');
    expect(transaction.$executeRaw.mock.calls[0]).toContain(10);
  });

  it('stores retry failures with a bounded exponential delay', async () => {
    const executeRaw = vi.fn().mockResolvedValue(1);
    const service = new OutboxService(
      { $executeRaw: executeRaw } as unknown as PrismaService,
      {
        get: vi.fn((name: string) =>
          name === 'EMAIL_RETRY_BASE_DELAY_MS' ? '1000' : undefined,
        ),
      } as unknown as ConfigService,
    );

    await expect(service.fail(event, new Error('network error'))).resolves.toEqual({
      updated: true,
      terminal: false,
      delayMs: 2000,
    });
    expect(executeRaw.mock.calls[0]).toContain(2000);
    expect(executeRaw.mock.calls[0]).toContain('network error');
  });

  it('marks exhausted attempts terminal and sanitizes stored errors', async () => {
    const executeRaw = vi.fn().mockResolvedValue(1);
    const service = new OutboxService(
      { $executeRaw: executeRaw } as unknown as PrismaService,
      { get: vi.fn() } as unknown as ConfigService,
    );
    const exhausted = { ...event, attempts: 5, maxAttempts: 5 };
    await expect(
      service.fail(exhausted, new Error('failed for john@example.com')),
    ).resolves.toMatchObject({ updated: true, terminal: true, delayMs: 0 });
    expect(executeRaw.mock.calls[0]).toContain('failed for [redacted-email]');
  });

  it('caps retry delays at one day even for very large attempt counts', async () => {
    const executeRaw = vi.fn().mockResolvedValue(1);
    const service = new OutboxService(
      { $executeRaw: executeRaw } as unknown as PrismaService,
      {
        get: vi.fn((name: string) =>
          name === 'EMAIL_RETRY_BASE_DELAY_MS' ? '1000' : undefined,
        ),
      } as unknown as ConfigService,
    );
    await expect(
      service.fail(
        { ...event, attempts: 100, maxAttempts: 101 },
        new Error('network error'),
      ),
    ).resolves.toMatchObject({ terminal: false, delayMs: 86_400_000 });
    expect(executeRaw.mock.calls[0]).toContain(86_400_000);
  });
});
