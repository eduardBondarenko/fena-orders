import { RefundsService } from './refunds.service.js';
import { OrderExpirationService } from './services/order-expiration.service.js';
import { TransactionRunner } from './services/transaction-runner.service.js';
import { OrdersService } from './orders.service.js';
import { InventoryService } from './services/inventory.service.js';

describe('RefundsService', () => {
  const refund = {
    id: 'refund-id',
    orderId: '00000000-0000-4000-8000-000000000101',
    paymentAttemptId: 'payment-id',
    amountMinor: 1234n,
    currency: 'GBP',
    idempotencyKey: 'refund-key',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  };
  const order = { id: refund.orderId } as never;
  const transaction = {
    refund: { findUnique: vi.fn() },
    paymentAttempt: { findMany: vi.fn() },
  };
  const expiration = {
    lockOrder: vi.fn(),
    loadOrder: vi.fn(),
  };
  const transactions = { run: vi.fn() };
  const orders = { toOrderResponse: vi.fn().mockReturnValue({ id: order.id }) };
  let service: RefundsService;

  beforeEach(() => {
    vi.clearAllMocks();
    expiration.lockOrder.mockResolvedValue(true);
    expiration.loadOrder.mockResolvedValue(order);
    transaction.refund.findUnique.mockResolvedValue(refund);
    transaction.paymentAttempt.findMany.mockResolvedValue([]);
    transactions.run.mockImplementation(
      async (
        callback: (tx: typeof transaction) => Promise<unknown>,
      ): Promise<unknown> => callback(transaction),
    );
    service = new RefundsService(
      transactions as unknown as TransactionRunner,
      expiration as unknown as OrderExpirationService,
      orders as unknown as OrdersService,
      {} as InventoryService,
    );
  });

  it('replays the persisted refund for the same key', async () => {
    const result = await service.refund(refund.orderId, 'refund-key');
    expect(result.replayed).toBe(true);
    expect(result.response).toMatchObject({
      refund: {
        id: refund.id,
        amountMinor: '1234',
        currency: 'GBP',
      },
      order: { id: refund.orderId },
    });
  });

  it('rejects a different key after a refund exists', async () => {
    await expect(
      service.refund(refund.orderId, 'another-key'),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'refund_already_exists' },
    });
  });

  it('validates the idempotency key before starting a transaction', async () => {
    await expect(
      service.refund(refund.orderId, undefined),
    ).rejects.toMatchObject({
      status: 400,
      response: { code: 'invalid_request' },
    });
    expect(transactions.run).not.toHaveBeenCalled();
  });
});
