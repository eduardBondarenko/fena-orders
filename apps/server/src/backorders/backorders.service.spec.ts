import { createHash } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service.js';
import { TransactionRunner } from '../orders/services/transaction-runner.service.js';
import { BackordersService } from './backorders.service.js';

describe('BackordersService', () => {
  const transaction = {
    $queryRaw: vi.fn(),
    backorderRequest: { findUnique: vi.fn() },
  };
  const transactions = { run: vi.fn() };
  const prisma = {};
  const config = { get: vi.fn().mockReturnValue('5') };
  let service: BackordersService;
  const existing = {
    id: 'backorder-id',
    customerEmail: 'john@example.com',
    productId: '00000000-0000-4000-8000-000000000105',
    productName: 'Sample product',
    quantity: 2,
    comment: null,
    status: 'PENDING_REVIEW',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    requestHash: createHash('sha256')
      .update(
        JSON.stringify({
          email: 'john@example.com',
          productId: '00000000-0000-4000-8000-000000000105',
          quantity: 2,
          comment: null,
        }),
      )
      .digest('hex'),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    transaction.$queryRaw.mockResolvedValue([
      { id: 'customer-id', name: 'John Smith', email: 'john@example.com' },
    ]);
    transaction.backorderRequest.findUnique.mockResolvedValue(existing);
    transactions.run.mockImplementation(
      async (
        callback: (tx: typeof transaction) => Promise<unknown>,
      ): Promise<unknown> => callback(transaction),
    );
    service = new BackordersService(
      prisma as PrismaService,
      transactions as unknown as TransactionRunner,
      config as unknown as ConfigService,
    );
  });

  it('replays an equivalent normalized request before checking availability', async () => {
    const result = await service.create(
      {
        email: ' JOHN@example.com ',
        productId: existing.productId.toUpperCase(),
        quantity: 2,
        comment: '  ',
      },
      'backorder-key',
    );

    expect(result.replayed).toBe(true);
    expect(result.backorder).toMatchObject({
      id: existing.id,
      customerEmail: existing.customerEmail,
      status: 'pending_review',
    });
    expect(transaction.backorderRequest.findUnique).toHaveBeenCalled();
  });

  it('rejects conflicting reuse of the customer-scoped key', async () => {
    await expect(
      service.create(
        {
          email: 'john@example.com',
          productId: existing.productId,
          quantity: 3,
        },
        'backorder-key',
      ),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'idempotency_conflict' },
    });
  });

  it('requires an idempotency key before opening a transaction', async () => {
    await expect(
      service.create(
        {
          email: 'john@example.com',
          productId: existing.productId,
          quantity: 2,
        },
        undefined,
      ),
    ).rejects.toMatchObject({
      status: 400,
      response: { code: 'invalid_request' },
    });
    expect(transactions.run).not.toHaveBeenCalled();
  });
});
