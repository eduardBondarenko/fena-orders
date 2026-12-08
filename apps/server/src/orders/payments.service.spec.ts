import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';

import { PaymentsService } from './payments.service.js';
import { OrderExpirationService } from './services/order-expiration.service.js';
import { TransactionRunner } from './services/transaction-runner.service.js';
import { InventoryService } from './services/inventory.service.js';
import { OrdersService } from './orders.service.js';

describe('PaymentsService', () => {
  let service: PaymentsService;
  const attempt = {
    id: 'attempt-id',
    orderId: '00000000-0000-4000-8000-000000000101',
    status: 'FAILED',
    amountMinor: 1234n,
    currency: 'GBP',
    idempotencyKey: 'payment-key',
    failureReason: 'simulated_failure',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  };
  const order = {
    id: attempt.orderId,
    status: 'PENDING',
    paymentStatus: 'PENDING',
  };
  const transaction = {
    paymentAttempt: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    refund: {
      findUnique: vi.fn(),
    },
  };
  const expiration = {
    lockOrder: vi.fn(),
    loadOrder: vi.fn(),
    lockResourcesAndRefresh: vi.fn(),
    expiredConflict: vi.fn(),
  };
  const transactions = {
    run: vi.fn(),
  };
  const inventory = {};
  const orders = {
    toOrderResponse: vi.fn().mockReturnValue({ id: order.id }),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    expiration.lockOrder.mockResolvedValue(true);
    expiration.loadOrder.mockResolvedValue(order);
    transaction.paymentAttempt.findUnique.mockResolvedValue(attempt);
    transaction.paymentAttempt.findMany.mockResolvedValue([attempt]);
    transaction.refund.findUnique.mockResolvedValue(null);
    transactions.run.mockImplementation(
      async (
        callback: (tx: typeof transaction) => Promise<unknown>,
      ): Promise<unknown> => callback(transaction),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PaymentsService,
        { provide: ConfigService, useValue: { get: vi.fn().mockReturnValue('5') } },
        { provide: TransactionRunner, useValue: transactions },
        { provide: OrderExpirationService, useValue: expiration },
        { provide: InventoryService, useValue: inventory },
        { provide: OrdersService, useValue: orders },
      ],
    }).compile();

    service = module.get<PaymentsService>(PaymentsService);
  });

  it('rejects a missing idempotency key before starting a transaction', async () => {
    await expect(
      service.create(order.id, undefined, { outcome: 'success' }),
    ).rejects.toMatchObject({ response: { code: 'invalid_request' } });
    expect(transactions.run).not.toHaveBeenCalled();
  });

  it('replays a persisted failed attempt with the current order response', async () => {
    const result = await service.create(
      order.id,
      'payment-key',
      { outcome: 'failure' },
    );

    expect(result.replayed).toBe(true);
    expect(result.response).toMatchObject({
      paymentAttempt: {
        id: attempt.id,
        status: 'failed',
        amountMinor: '1234',
      },
      order: { id: order.id },
    });
    expect(expiration.lockResourcesAndRefresh).not.toHaveBeenCalled();
  });

  it('rejects reusing a payment idempotency key for a different outcome', async () => {
    await expect(
      service.create(order.id, 'payment-key', { outcome: 'success' }),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'idempotency_conflict' },
    });
    expect(expiration.lockResourcesAndRefresh).not.toHaveBeenCalled();
  });
});
