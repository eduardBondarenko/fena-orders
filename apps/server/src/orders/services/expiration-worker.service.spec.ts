import { ConfigService } from '@nestjs/config';

import { PrismaService } from '../../prisma/prisma.service.js';
import { ExpirationWorkerService } from './expiration-worker.service.js';
import { OrderExpirationService } from './order-expiration.service.js';
import { TransactionRunner } from './transaction-runner.service.js';

describe('ExpirationWorkerService', () => {
  it('validates poll intervals and continues after recoverable poll errors', async () => {
    const config = {
      get: vi.fn().mockReturnValue('0'),
    };
    const prisma = {
      $queryRaw: vi.fn().mockRejectedValueOnce(new Error('database unavailable'))
        .mockResolvedValueOnce([]),
    };
    const service = new ExpirationWorkerService(
      config as unknown as ConfigService,
      prisma as unknown as PrismaService,
      {} as TransactionRunner,
      {} as OrderExpirationService,
    );

    expect(() => service.start()).toThrow(
      'EXPIRATION_POLL_INTERVAL_MS must be a positive integer',
    );
    await service.poll();
    await service.poll();
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    await service.stop();
  });
});
