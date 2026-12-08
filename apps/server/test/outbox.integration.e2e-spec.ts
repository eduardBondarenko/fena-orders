import { randomUUID } from 'node:crypto';
import { Test, TestingModule } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { OutboxNotificationService } from '../src/notifications/outbox-notification.service.js';
import { OutboxService } from '../src/notifications/outbox.service.js';
import { EmailSender, TemporaryEmailDeliveryError } from '../src/notifications/email-sender.js';
import {
  OutboxEventType,
  OutboxStatus,
} from '../src/generated/prisma/enums.js';
import type { Prisma } from '../src/generated/prisma/client.js';

describe('Outbox PostgreSQL integration', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let outbox: OutboxService;
  let notifications: OutboxNotificationService;
  const eventIds: string[] = [];
  const send = vi.fn();

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(EmailSender)
      .useValue({ send })
      .compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    outbox = app.get(OutboxService);
    notifications = app.get(OutboxNotificationService);
  }, 30_000);

  afterAll(async () => {
    if (eventIds.length > 0) {
      await prisma.outboxEvent.deleteMany({
        where: { id: { in: eventIds } },
      });
    }
    await app.close();
  }, 30_000);

  beforeEach(() => {
    send.mockReset();
    send.mockResolvedValue(undefined);
  });

  async function createEvent(options?: {
    eventType?: OutboxEventType;
    payload?: Prisma.InputJsonValue;
    maxAttempts?: number;
    attempts?: number;
    status?: OutboxStatus;
    lockedUntil?: Date | null;
    lockToken?: string | null;
  }) {
    const event = await prisma.outboxEvent.create({
      data: {
        eventType: options?.eventType ?? OutboxEventType.ORDER_PAID,
        aggregateId: randomUUID(),
        payload: options?.payload ?? orderPayload(),
        maxAttempts: options?.maxAttempts ?? 3,
        attempts: options?.attempts ?? 0,
        status: options?.status ?? OutboxStatus.PENDING,
        nextAttemptAt: new Date(Date.now() - 1_000),
        lockedUntil: options?.lockedUntil ?? null,
        lockToken: options?.lockToken ?? null,
      },
    });
    eventIds.push(event.id);
    return event;
  }

  function orderPayload(): Prisma.InputJsonValue {
    return {
      orderId: randomUUID(),
      customerName: 'Isolated Test Customer',
      customerEmail: 'isolated@example.com',
      currency: 'GBP',
      items: [
        {
          productName: 'Test Product',
          quantity: 1,
          unitPriceMinor: '1000',
          subtotalMinor: '1000',
          discountMinor: '0',
          vatMinor: '200',
          totalMinor: '1200',
        },
      ],
      totals: {
        subtotalMinor: '1000',
        discountMinor: '0',
        vatMinor: '200',
        totalMinor: '1200',
      },
      paidAt: new Date().toISOString(),
    };
  }

  function backorderPayload(): Prisma.InputJsonValue {
    return {
      backorderRequestId: randomUUID(),
      customerName: 'Isolated Test Customer',
      customerEmail: 'isolated@example.com',
      productName: 'Test Product',
      quantity: 2,
      createdAt: new Date().toISOString(),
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
    };
  }

  it('processes order-paid and backorder events and retains processed history', async () => {
    const paid = await createEvent();
    const backorder = await createEvent({
      eventType: OutboxEventType.BACKORDER_REQUEST_CREATED,
      payload: backorderPayload(),
    });

    await expect(notifications.processNext(paid.id)).resolves.toBe(true);
    await expect(notifications.processNext(backorder.id)).resolves.toBe(true);

    const [paidState, backorderState] = await Promise.all([
      prisma.outboxEvent.findUniqueOrThrow({ where: { id: paid.id } }),
      prisma.outboxEvent.findUniqueOrThrow({ where: { id: backorder.id } }),
    ]);
    expect(paidState).toMatchObject({
      status: OutboxStatus.PROCESSED,
      attempts: 1,
      lockToken: null,
      lockedUntil: null,
      lastError: null,
    });
    expect(paidState.processedAt).toBeInstanceOf(Date);
    expect(backorderState).toMatchObject({
      status: OutboxStatus.PROCESSED,
      attempts: 1,
    });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls.map(([message]) => message)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          deliveryId: paid.id,
          template: 'order_paid_confirmation',
        }),
        expect.objectContaining({
          deliveryId: backorder.id,
          template: 'backorder_request_confirmation',
        }),
      ]),
    );
    await expect(notifications.processNext(paid.id)).resolves.toBe(false);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('retries a temporary delivery failure and processes after the retry is due', async () => {
    const event = await createEvent({ maxAttempts: 2 });
    send.mockRejectedValueOnce(new TemporaryEmailDeliveryError());

    await expect(notifications.processNext(event.id)).resolves.toBe(true);
    let persisted = await prisma.outboxEvent.findUniqueOrThrow({
      where: { id: event.id },
    });
    expect(persisted).toMatchObject({
      status: OutboxStatus.PENDING,
      attempts: 1,
      lockToken: null,
      lockedUntil: null,
      lastError: 'Simulated temporary email delivery failure',
    });
    expect(persisted.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());

    await prisma.outboxEvent.update({
      where: { id: event.id },
      data: { nextAttemptAt: new Date(Date.now() - 1_000) },
    });
    await expect(notifications.processNext(event.id)).resolves.toBe(true);
    persisted = await prisma.outboxEvent.findUniqueOrThrow({
      where: { id: event.id },
    });
    expect(persisted).toMatchObject({
      status: OutboxStatus.PROCESSED,
      attempts: 2,
      lastError: null,
    });
  });

  it('fails permanently after the final permitted attempt', async () => {
    const event = await createEvent({ maxAttempts: 1 });
    send.mockRejectedValue(new TemporaryEmailDeliveryError());

    await expect(notifications.processNext(event.id)).resolves.toBe(true);
    const persisted = await prisma.outboxEvent.findUniqueOrThrow({
      where: { id: event.id },
    });
    expect(persisted).toMatchObject({
      status: OutboxStatus.FAILED,
      attempts: 1,
      lockToken: null,
      lockedUntil: null,
      lastError: 'Simulated temporary email delivery failure',
    });
  });

  it('permanently fails malformed payloads without sending or retrying', async () => {
    const event = await createEvent({
      payload: { invalid: true },
      maxAttempts: 5,
    });
    await expect(notifications.processNext(event.id)).resolves.toBe(true);
    const persisted = await prisma.outboxEvent.findUniqueOrThrow({
      where: { id: event.id },
    });
    expect(persisted).toMatchObject({
      status: OutboxStatus.FAILED,
      attempts: 1,
      lastError: 'Invalid ORDER_PAID payload',
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('reclaims expired leases and increments attempts with a new token', async () => {
    const oldToken = randomUUID();
    const event = await createEvent({
      status: OutboxStatus.PROCESSING,
      attempts: 1,
      maxAttempts: 3,
      lockedUntil: new Date(Date.now() - 1_000),
      lockToken: oldToken,
    });
    const claim = await outbox.claimNext(event.id);
    expect(claim).toMatchObject({ id: event.id, attempts: 2 });
    expect(claim?.lockToken).not.toBe(oldToken);
    const persisted = await prisma.outboxEvent.findUniqueOrThrow({
      where: { id: event.id },
    });
    expect(persisted.lockedUntil?.getTime()).toBeGreaterThan(Date.now());
  });

  it('fails an expired final-attempt lease as delivery outcome uncertain', async () => {
    const event = await createEvent({
      status: OutboxStatus.PROCESSING,
      attempts: 1,
      maxAttempts: 1,
      lockedUntil: new Date(Date.now() - 1_000),
      lockToken: randomUUID(),
    });
    await expect(outbox.claimNext(event.id)).resolves.toBeUndefined();
    const persisted = await prisma.outboxEvent.findUniqueOrThrow({
      where: { id: event.id },
    });
    expect(persisted).toMatchObject({
      status: OutboxStatus.FAILED,
      attempts: 1,
      lockedUntil: null,
      lockToken: null,
      lastError: 'Delivery outcome uncertain: final attempt lease expired',
    });
  });

  it('prevents stale lock tokens from completing or failing a newer claim', async () => {
    const event = await createEvent();
    const claim = await outbox.claimNext(event.id);
    if (!claim) throw new Error('Expected the isolated event to be claimed');
    await prisma.outboxEvent.update({
      where: { id: event.id },
      data: {
        lockToken: randomUUID(),
        lockedUntil: new Date(Date.now() + 60_000),
      },
    });

    await expect(outbox.complete(claim)).resolves.toBe(false);
    await expect(
      outbox.fail(claim, new Error('stale')),
    ).resolves.toMatchObject({ updated: false });
    const persisted = await prisma.outboxEvent.findUniqueOrThrow({
      where: { id: event.id },
    });
    expect(persisted.status).toBe(OutboxStatus.PROCESSING);
    expect(persisted.lastError).toBeNull();
  });

  it('does not permit completion after the current claim lease expires', async () => {
    const event = await createEvent();
    const claim = await outbox.claimNext(event.id);
    if (!claim) throw new Error('Expected the isolated event to be claimed');
    await prisma.outboxEvent.update({
      where: { id: event.id },
      data: { lockedUntil: new Date(Date.now() - 1_000) },
    });

    await expect(outbox.complete(claim)).resolves.toBe(false);
    await expect(
      outbox.fail(claim, new Error('late failure')),
    ).resolves.toMatchObject({ updated: false });
  });

  it('allows only one concurrent worker to claim the same event', async () => {
    const event = await createEvent();
    const claims = await Promise.all([
      outbox.claimNext(event.id),
      outbox.claimNext(event.id),
    ]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    const persisted = await prisma.outboxEvent.findUniqueOrThrow({
      where: { id: event.id },
    });
    expect(persisted.attempts).toBe(1);
  });

  it('recovers persisted pending events after a worker restart', async () => {
    const event = await createEvent();
    await expect(notifications.processNext(event.id)).resolves.toBe(true);
    const persisted = await prisma.outboxEvent.findUniqueOrThrow({
      where: { id: event.id },
    });
    expect(persisted.status).toBe(OutboxStatus.PROCESSED);
  });
});
