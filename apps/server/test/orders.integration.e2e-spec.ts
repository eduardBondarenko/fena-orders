import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';

import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { InventoryService } from '../src/orders/services/inventory.service.js';
import { TransactionRunner } from '../src/orders/services/transaction-runner.service.js';
import { OrderExpirationService } from '../src/orders/services/order-expiration.service.js';
import { ExpirationWorkerService } from '../src/orders/services/expiration-worker.service.js';
import { BackordersService } from '../src/backorders/backorders.service.js';
import { OutboxNotificationService } from '../src/notifications/outbox-notification.service.js';
import {
  EmailSender,
  TemporaryEmailDeliveryError,
} from '../src/notifications/email-sender.js';

describe('Orders PostgreSQL integration', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const customerIds: string[] = [];
  const productIds: string[] = [];
  const couponIds: string[] = [];
  const orderIds: string[] = [];
  const backorderIds: string[] = [];

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
        transformOptions: { enableImplicitConversion: false },
        exceptionFactory: () =>
          new BadRequestException({
            statusCode: 400,
            code: 'invalid_request',
            message: 'Request validation failed',
          }),
      }),
    );
    await app.init();
    prisma = app.get(PrismaService);
  }, 30_000);

  afterAll(async () => {
    if (customerIds.length > 0) {
      const orders = await prisma.order.findMany({
        where: { customerId: { in: customerIds } },
        select: { id: true },
      });
      const cleanupOrderIds = [
        ...new Set([...orderIds, ...orders.map((order) => order.id)]),
      ];
      const backorders = await prisma.backorderRequest.findMany({
        where: { customerId: { in: customerIds } },
        select: { id: true },
      });
      const cleanupBackorderIds = [
        ...new Set([...backorderIds, ...backorders.map((record) => record.id)]),
      ];
      if (cleanupBackorderIds.length > 0) {
        await prisma.backorderRequest.deleteMany({
          where: { id: { in: cleanupBackorderIds } },
        });
      }
      if (cleanupOrderIds.length > 0) {
        await prisma.refund.deleteMany({
          where: { orderId: { in: cleanupOrderIds } },
        });
      }
      if (cleanupOrderIds.length > 0) {
        await prisma.orderItem.deleteMany({
          where: { orderId: { in: cleanupOrderIds } },
        });
        await prisma.paymentAttempt.deleteMany({
          where: { orderId: { in: cleanupOrderIds } },
        });
        await prisma.outboxEvent.deleteMany({
          where: {
            aggregateId: {
              in: [...cleanupOrderIds, ...cleanupBackorderIds],
            },
          },
        });
        await prisma.order.deleteMany({
          where: { id: { in: cleanupOrderIds } },
        });
      }
      if (couponIds.length > 0) {
        await prisma.discountCoupon.deleteMany({
          where: { id: { in: couponIds } },
        });
      }
      if (productIds.length > 0) {
        await prisma.product.deleteMany({
          where: { id: { in: productIds } },
        });
      }
      await prisma.customer.deleteMany({
        where: { id: { in: customerIds } },
      });
    }
    await app.close();
  }, 30_000);

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function createCustomer(
    country: 'GB' | 'IE' = 'GB',
    currency: 'GBP' | 'EUR' = 'GBP',
  ) {
    const email = `orders-${randomUUID()}@example.com`;
    const customer = await prisma.customer.create({
      data: {
        name: `Integration ${randomUUID()}`,
        email,
        deliveryCountry: country,
        orderCurrency: currency,
      },
    });
    customerIds.push(customer.id);
    return customer;
  }

  async function createProduct(options?: {
    stock?: number;
    reserved?: number;
    gbp?: number | null;
    eur?: number | null;
    category?: 'FURNITURE' | 'ELECTRONICS' | null;
    allowBackorder?: boolean;
  }) {
    const product = await prisma.product.create({
      data: {
        name: `Integration product ${randomUUID()}`,
        shortDescription: 'Isolated order test fixture',
        category: options?.category ?? 'FURNITURE',
        inStock: options?.stock ?? 5,
        reservedStock: options?.reserved ?? 0,
        allowSellingWhenOutOfStock: options?.allowBackorder ?? false,
        gbpMinor: options?.gbp === undefined ? 1000 : options.gbp,
        eurMinor: options?.eur === undefined ? 1200 : options.eur,
      },
    });
    productIds.push(product.id);
    return product;
  }

  async function createCoupon(
    customerId: string,
    options?: {
      code?: string;
      category?: 'FURNITURE' | 'ELECTRONICS' | null;
      discountPercentage?: number;
      maxUses?: number;
    },
  ) {
    const coupon = await prisma.discountCoupon.create({
      data: {
        customerId,
        code: options?.code ?? 'INTEGRATION10',
        category: options?.category ?? null,
        discountPercentage: options?.discountPercentage ?? 10,
        maxUses: options?.maxUses ?? 1,
      },
    });
    couponIds.push(coupon.id);
    return coupon;
  }

  function createRequest(
    email: string,
    items: Array<{ productId: string; quantity: number }>,
    couponCode?: string,
  ) {
    return {
      email,
      items,
      ...(couponCode === undefined ? {} : { couponCode }),
    };
  }

  async function createOrder(
    customer: Awaited<ReturnType<typeof createCustomer>>,
    product: Awaited<ReturnType<typeof createProduct>>,
    quantity = 1,
    couponCode?: string,
  ) {
    const response = await request(app.getHttpServer())
      .post('/api/orders')
      .set('Idempotency-Key', `fixture-${randomUUID()}`)
      .send(
        createRequest(
          customer.email,
          [{ productId: product.id, quantity }],
          couponCode,
        ),
      )
      .expect(201);
    orderIds.push(response.body.id as string);
    return response;
  }

  function backorderRequest(
    email: string,
    productId: string,
    quantity: number,
    comment?: string,
  ) {
    return {
      email,
      productId,
      quantity,
      ...(comment === undefined ? {} : { comment }),
    };
  }

  async function createBackorder(
    email: string,
    productId: string,
    quantity: number,
    idempotencyKey: string,
    comment?: string,
  ) {
    const response = await request(app.getHttpServer())
      .post('/api/backorder-requests')
      .set('Idempotency-Key', idempotencyKey)
      .send(backorderRequest(email, productId, quantity, comment))
      .expect(201);
    backorderIds.push(response.body.id as string);
    return response;
  }

  async function waitForOrderStatus(
    orderId: string,
    status: 'COMPLETED' | 'CANCELLED',
    timeoutMs = 2_000,
  ) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const order = await prisma.order.findUnique({ where: { id: orderId } });
      if (order?.status === status) return order;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`Order ${orderId} did not reach ${status}`);
  }

  it('creates a fully snapshotted order and reserves stock and coupon atomically', async () => {
    const customer = await createCustomer();
    const product = await createProduct({ gbp: 1000, eur: null });
    const coupon = await createCoupon(customer.id, {
      discountPercentage: 10,
      maxUses: 2,
    });

    const response = await request(app.getHttpServer())
      .post('/api/orders')
      .set('Idempotency-Key', 'integration-create-1')
      .send(
        createRequest(
          customer.email,
          [{ productId: product.id, quantity: 2 }],
          coupon.code,
        ),
      )
      .expect(201);
    orderIds.push(response.body.id as string);

    expect(response.body).toMatchObject({
      customerName: customer.name,
      customerEmail: customer.email,
      deliveryCountry: 'GB',
      currency: 'GBP',
      couponCode: coupon.code,
      status: 'pending',
      paymentStatus: 'pending',
      totals: {
        subtotalMinor: '2000',
        discountMinor: '200',
        vatMinor: '360',
        totalMinor: '2160',
      },
      items: [
        {
          productId: product.id,
          originalCurrency: 'GBP',
          originalUnitPriceMinor: '1000',
          priceSource: 'direct',
          exchangeRateId: null,
          subtotalMinor: '2000',
          discountPercentage: 10,
          discountMinor: '200',
          vatRate: 20,
          vatMinor: '360',
          totalMinor: '2160',
        },
      ],
    });
    expect(response.body).not.toHaveProperty('requestHash');
    expect(response.body).not.toHaveProperty('idempotencyKey');

    const persistedOrder = await prisma.order.findUniqueOrThrow({
      where: { id: response.body.id as string },
      include: { items: true },
    });
    expect(persistedOrder.expiresAt.getTime() - persistedOrder.createdAt.getTime())
      .toBe(Number(process.env.ORDER_EXPIRATION_MINUTES ?? 10) * 60_000);
    expect(persistedOrder.status).toBe('PENDING');
    expect(persistedOrder.paymentStatus).toBe('PENDING');
    expect(persistedOrder.items[0].subtotalMinor).toBe(2000n);
    expect(persistedOrder.items[0].discountMinor).toBe(200n);

    const [persistedProduct, persistedCoupon, persistedCustomer] =
      await Promise.all([
        prisma.product.findUniqueOrThrow({ where: { id: product.id } }),
        prisma.discountCoupon.findUniqueOrThrow({ where: { id: coupon.id } }),
        prisma.customer.findUniqueOrThrow({ where: { id: customer.id } }),
      ]);
    expect(persistedProduct).toMatchObject({ inStock: 5, reservedStock: 2 });
    expect(persistedCoupon).toMatchObject({ usedCount: 0, reservedCount: 1 });
    expect(persistedCustomer).toMatchObject({
      completedOrdersCount: 0,
      abandonedOrdersCount: 0,
    });
    expect(await prisma.paymentAttempt.count({ where: { orderId: persistedOrder.id } }))
      .toBe(0);
    expect(await prisma.refund.count({ where: { orderId: persistedOrder.id } }))
      .toBe(0);
    expect(
      await prisma.outboxEvent.count({
        where: { aggregateId: persistedOrder.id },
      }),
    ).toBe(0);
  });

  it('replays equivalent normalized requests, including reordered duplicate lines', async () => {
    const customer = await createCustomer();
    const first = await createProduct({ stock: 5 });
    const second = await createProduct({ stock: 5 });

    const created = await request(app.getHttpServer())
      .post('/api/orders')
      .set('Idempotency-Key', 'integration-idem-equivalent')
      .send(
        createRequest(customer.email, [
          { productId: first.id, quantity: 2 },
          { productId: second.id, quantity: 1 },
        ]),
      )
      .expect(201);
    orderIds.push(created.body.id as string);

    const replay = await request(app.getHttpServer())
      .post('/api/orders')
      .set('Idempotency-Key', 'integration-idem-equivalent')
      .send(
        createRequest(customer.email.toUpperCase(), [
          { productId: second.id, quantity: 1 },
          { productId: first.id.toUpperCase(), quantity: 1 },
          { productId: first.id, quantity: 1 },
        ]),
      )
      .expect(200);
    expect(replay.body).toEqual(created.body);
  });

  it('rejects invalid requests, missing customers or products, and invalid idempotency headers', async () => {
    const customer = await createCustomer();
    const product = await createProduct();
    const validBody = createRequest(customer.email, [
      { productId: product.id, quantity: 1 },
    ]);

    await request(app.getHttpServer())
      .post('/api/orders')
      .send(validBody)
      .expect(400)
      .expect(({ body }) => {
        expect(body.code).toBe('invalid_request');
      });

    await request(app.getHttpServer())
      .post('/api/orders')
      .set('Idempotency-Key', 'integration-invalid-empty')
      .send({ ...validBody, items: [] })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/orders')
      .set('Idempotency-Key', 'x'.repeat(256))
      .send(validBody)
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/orders')
      .set('Idempotency-Key', 'integration-unknown-customer')
      .send({
        ...validBody,
        email: 'unknown-order-customer@example.com',
      })
      .expect(404)
      .expect(({ body }) => {
        expect(body.code).toBe('customer_not_found');
      });

    await request(app.getHttpServer())
      .post('/api/orders')
      .set('Idempotency-Key', 'integration-unknown-product')
      .send(
        createRequest(customer.email, [
          {
            productId: '00000000-0000-4000-8000-000000000999',
            quantity: 1,
          },
        ]),
      )
      .expect(404)
      .expect(({ body }) => {
        expect(body.code).toBe('product_not_found');
      });
  });

  it('returns an existing order before checking changed stock or coupon availability', async () => {
    const customer = await createCustomer();
    const product = await createProduct({ stock: 1 });
    const coupon = await createCoupon(customer.id, { maxUses: 1 });
    const body = createRequest(
      customer.email,
      [{ productId: product.id, quantity: 1 }],
      coupon.code,
    );
    const created = await request(app.getHttpServer())
      .post('/api/orders')
      .set('Idempotency-Key', 'integration-idem-replay')
      .send(body)
      .expect(201);
    orderIds.push(created.body.id as string);

    const replay = await request(app.getHttpServer())
      .post('/api/orders')
      .set('Idempotency-Key', 'integration-idem-replay')
      .send(body)
      .expect(200);
    expect(replay.body).toEqual(created.body);

    const conflict = await request(app.getHttpServer())
      .post('/api/orders')
      .set('Idempotency-Key', 'integration-idem-replay')
      .send(
        createRequest(
          customer.email,
          [{ productId: product.id, quantity: 2 }],
          coupon.code,
        ),
      )
      .expect(409);
    expect(conflict.body.code).toBe('idempotency_conflict');
  });

  it('creates only one order for concurrent requests with the same idempotency key', async () => {
    const customer = await createCustomer();
    const product = await createProduct({ stock: 2 });
    const body = createRequest(customer.email, [
      { productId: product.id, quantity: 1 },
    ]);

    const results = await Promise.all([
      request(app.getHttpServer())
        .post('/api/orders')
        .set('Idempotency-Key', 'integration-idem-concurrent')
        .send(body),
      request(app.getHttpServer())
        .post('/api/orders')
        .set('Idempotency-Key', 'integration-idem-concurrent')
        .send(body),
    ]);

    expect(results.map((result) => result.status).sort((a, b) => a - b)).toEqual([
      200,
      201,
    ]);
    orderIds.push(results[0].body.id as string);
    expect(results[0].body.id).toBe(results[1].body.id);
    expect(
      await prisma.order.count({ where: { customerId: customer.id } }),
    ).toBe(1);
    expect(
      await prisma.product.findUniqueOrThrow({ where: { id: product.id } }),
    ).toMatchObject({ inStock: 2, reservedStock: 1 });
  });

  it('allows only one customer to reserve the last physical unit', async () => {
    const firstCustomer = await createCustomer();
    const secondCustomer = await createCustomer();
    const product = await createProduct({ stock: 1 });
    const body = (email: string) =>
      createRequest(email, [{ productId: product.id, quantity: 1 }]);

    const results = await Promise.all([
      request(app.getHttpServer())
        .post('/api/orders')
        .set('Idempotency-Key', 'integration-last-unit-a')
        .send(body(firstCustomer.email)),
      request(app.getHttpServer())
        .post('/api/orders')
        .set('Idempotency-Key', 'integration-last-unit-b')
        .send(body(secondCustomer.email)),
    ]);

    expect(results.map((result) => result.status).sort((a, b) => a - b)).toEqual([
      201,
      409,
    ]);
    for (const result of results) {
      if (result.status === 201) orderIds.push(result.body.id as string);
    }
    expect(
      await prisma.product.findUniqueOrThrow({ where: { id: product.id } }),
    ).toMatchObject({ inStock: 1, reservedStock: 1 });
  });

  it('prevents coupon usage exceeding its limit and does not leave failed reservations', async () => {
    const customer = await createCustomer();
    const product = await createProduct({ stock: 5 });
    const coupon = await createCoupon(customer.id, { maxUses: 1 });
    const body = createRequest(
      customer.email,
      [{ productId: product.id, quantity: 1 }],
      coupon.code,
    );

    const results = await Promise.all([
      request(app.getHttpServer())
        .post('/api/orders')
        .set('Idempotency-Key', 'integration-coupon-a')
        .send(body),
      request(app.getHttpServer())
        .post('/api/orders')
        .set('Idempotency-Key', 'integration-coupon-b')
        .send(body),
    ]);

    expect(results.map((result) => result.status).sort((a, b) => a - b)).toEqual([
      201,
      400,
    ]);
    const successful = results.find((result) => result.status === 201);
    if (!successful) throw new Error('Expected one successful order');
    orderIds.push(successful.body.id as string);
    expect(
      await prisma.discountCoupon.findUniqueOrThrow({ where: { id: coupon.id } }),
    ).toMatchObject({ usedCount: 0, reservedCount: 1 });
    expect(
      await prisma.product.findUniqueOrThrow({ where: { id: product.id } }),
    ).toMatchObject({ inStock: 5, reservedStock: 1 });
  });

  it('locks multi-product orders in deterministic order despite opposite request ordering', async () => {
    const firstCustomer = await createCustomer();
    const secondCustomer = await createCustomer();
    const first = await createProduct({ stock: 4 });
    const second = await createProduct({ stock: 4 });
    const firstItems = [
      { productId: first.id, quantity: 1 },
      { productId: second.id, quantity: 1 },
    ];
    const secondItems = [...firstItems].reverse();

    const results = await Promise.all([
      request(app.getHttpServer())
        .post('/api/orders')
        .set('Idempotency-Key', 'integration-multi-a')
        .send(createRequest(firstCustomer.email, firstItems)),
      request(app.getHttpServer())
        .post('/api/orders')
        .set('Idempotency-Key', 'integration-multi-b')
        .send(createRequest(secondCustomer.email, secondItems)),
    ]);

    expect(results.map((result) => result.status)).toEqual([201, 201]);
    orderIds.push(...results.map((result) => result.body.id as string));
    const [persistedFirst, persistedSecond] = await Promise.all([
      prisma.product.findUniqueOrThrow({ where: { id: first.id } }),
      prisma.product.findUniqueOrThrow({ where: { id: second.id } }),
    ]);
    expect(persistedFirst.reservedStock).toBe(2);
    expect(persistedSecond.reservedStock).toBe(2);
  });

  it('rolls back a real PostgreSQL stock write when order persistence fails', async () => {
    const customer = await createCustomer();
    const product = await createProduct({ stock: 3 });
    const inventory = app.get(InventoryService);
    const reserve = inventory.reserve.bind(inventory);
    vi.spyOn(inventory, 'reserve').mockImplementation(async (...args) => {
      await reserve(...args);
      throw new Error('Controlled failure after reservation write');
    });

    await request(app.getHttpServer())
      .post('/api/orders')
      .set('Idempotency-Key', 'integration-rollback')
      .send(
        createRequest(customer.email, [
          { productId: product.id, quantity: 2 },
        ]),
      )
      .expect(500);

    expect(
      await prisma.product.findUniqueOrThrow({ where: { id: product.id } }),
    ).toMatchObject({ inStock: 3, reservedStock: 0 });
    expect(
      await prisma.order.count({ where: { customerId: customer.id } }),
    ).toBe(0);
  });

  it('persists conversion and coupon snapshots and never recalculates order details', async () => {
    const customer = await createCustomer('IE', 'EUR');
    const product = await createProduct({
      stock: 3,
      gbp: 1000,
      eur: null,
      category: 'FURNITURE',
    });
    const coupon = await createCoupon(customer.id, {
      discountPercentage: 15,
      category: 'FURNITURE',
    });
    const created = await request(app.getHttpServer())
      .post('/api/orders')
      .set('Idempotency-Key', 'integration-snapshot')
      .send(
        createRequest(
          customer.email,
          [{ productId: product.id, quantity: 1 }],
          coupon.code,
        ),
      )
      .expect(201);
    orderIds.push(created.body.id as string);

    expect(created.body.items[0]).toMatchObject({
      originalCurrency: 'GBP',
      originalUnitPriceMinor: '1000',
      priceSource: 'converted',
      exchangeRate: '1.17',
      unitPriceMinor: '1170',
      discountPercentage: 15,
      vatRate: 23,
    });

    const savedSnapshot = created.body.items[0];
    await prisma.product.update({
      where: { id: product.id },
      data: { gbpMinor: 99000 },
    });

    const detail = await request(app.getHttpServer())
      .get(`/api/orders/${created.body.id as string}`)
      .expect(200);
    expect(detail.body.items[0]).toEqual(savedSnapshot);
    expect(JSON.stringify(detail.body)).not.toContain('requestHash');
    expect(JSON.stringify(detail.body)).not.toContain('idempotencyKey');
  });

  it('lists and paginates persisted orders and returns validated historical details', async () => {
    const customer = await createCustomer();
    const product = await createProduct();
    const created = await request(app.getHttpServer())
      .post('/api/orders')
      .set('Idempotency-Key', 'integration-management')
      .send(
        createRequest(customer.email, [
          { productId: product.id, quantity: 1 },
        ]),
      )
      .expect(201);
    orderIds.push(created.body.id as string);

    const list = await request(app.getHttpServer())
      .get(`/api/orders?email=${encodeURIComponent(customer.email)}&page=1&limit=1`)
      .expect(200);
    expect(list.body).toMatchObject({
      page: 1,
      limit: 1,
      total: 1,
      items: [
        {
          id: created.body.id,
          customerName: customer.name,
          currency: 'GBP',
          subtotalMinor: '1000',
          status: 'pending',
          paymentStatus: 'pending',
        },
      ],
    });

    await request(app.getHttpServer()).get('/api/orders?page=0').expect(400);
    await request(app.getHttpServer()).get('/api/orders?limit=101').expect(400);

    const detail = await request(app.getHttpServer())
      .get(`/api/orders/${created.body.id as string}`)
      .expect(200);
    expect(detail.body).toMatchObject({
      customerEmail: customer.email,
      items: [{ productId: product.id, unitPriceMinor: '1000' }],
    });
    expect(detail.body).not.toHaveProperty('requestHash');
    expect(detail.body).not.toHaveProperty('idempotencyKey');

    await request(app.getHttpServer())
      .get('/api/orders/00000000-0000-4000-8000-000000000000')
      .expect(404);
    await request(app.getHttpServer()).get('/api/orders/not-a-uuid').expect(400);
  });

  it('settles a successful payment atomically and emits one immutable outbox event', async () => {
    const customer = await createCustomer();
    const product = await createProduct({ stock: 5, gbp: 2500 });
    const coupon = await createCoupon(customer.id, { discountPercentage: 10 });
    const created = await createOrder(customer, product, 2, coupon.code);
    const id = created.body.id as string;
    await prisma.discountCoupon.update({
      where: { id: coupon.id },
      data: { expired: true, expiresAt: new Date(Date.now() - 1_000) },
    });

    const paid = await request(app.getHttpServer())
      .post(`/api/orders/${id}/payments`)
      .set('Idempotency-Key', 'payment-success-1')
      .send({ outcome: 'success' })
      .expect(201);

    expect(paid.body).toMatchObject({
      paymentAttempt: {
        status: 'success',
        amountMinor: created.body.totals.totalMinor,
        currency: 'GBP',
        failureReason: null,
      },
      order: {
        id,
        status: 'completed',
        paymentStatus: 'paid',
        currency: 'GBP',
        totals: created.body.totals,
        paymentAttempts: [{ status: 'success' }],
      },
    });
    expect(Date.parse(paid.body.order.paidAt)).toBeGreaterThan(0);

    const [persistedOrder, persistedProduct, persistedCoupon, persistedCustomer] =
      await Promise.all([
        prisma.order.findUniqueOrThrow({ where: { id } }),
        prisma.product.findUniqueOrThrow({ where: { id: product.id } }),
        prisma.discountCoupon.findUniqueOrThrow({ where: { id: coupon.id } }),
        prisma.customer.findUniqueOrThrow({ where: { id: customer.id } }),
      ]);
    expect(persistedOrder).toMatchObject({
      status: 'COMPLETED',
      paymentStatus: 'PAID',
      totalMinor: BigInt(created.body.totals.totalMinor as string),
    });
    expect(persistedOrder.paidAt).toBeInstanceOf(Date);
    expect(persistedProduct).toMatchObject({ inStock: 3, reservedStock: 0 });
    expect(persistedCoupon).toMatchObject({ usedCount: 1, reservedCount: 0 });
    expect(persistedCustomer.completedOrdersCount).toBe(1);
    expect(
      await prisma.outboxEvent.count({
        where: {
          eventType: 'ORDER_PAID',
          aggregateId: id,
          status: 'PENDING',
        },
      }),
    ).toBe(1);

    const event = await prisma.outboxEvent.findFirstOrThrow({
      where: { aggregateId: id, eventType: 'ORDER_PAID' },
    });
    expect(event.payload).toMatchObject({
      orderId: id,
      customerName: customer.name,
      customerEmail: customer.email,
      currency: 'GBP',
      totals: created.body.totals,
      items: [{ productName: product.name, quantity: 2 }],
    });
    expect(JSON.stringify(event.payload)).toContain(
      `"totalMinor":"${created.body.totals.totalMinor as string}"`,
    );
    expect(event.maxAttempts).toBe(
      Number(process.env.EMAIL_MAX_ATTEMPTS ?? 5),
    );

    const replay = await request(app.getHttpServer())
      .post(`/api/orders/${id}/payments`)
      .set('Idempotency-Key', 'payment-success-1')
      .send({ outcome: 'success' })
      .expect(200);
    expect(replay.body.paymentAttempt.id).toBe(paid.body.paymentAttempt.id);
    expect(replay.body.order.status).toBe('completed');
    expect(
      await prisma.outboxEvent.count({
        where: { aggregateId: id, eventType: 'ORDER_PAID' },
      }),
    ).toBe(1);
    await request(app.getHttpServer())
      .post(`/api/orders/${id}/payments`)
      .set('Idempotency-Key', 'payment-success-1')
      .send({ outcome: 'failure' })
      .expect(409)
      .expect(({ body }) => {
        expect(body.code).toBe('idempotency_conflict');
      });
    await request(app.getHttpServer())
      .post(`/api/orders/${id}/payments`)
      .set('Idempotency-Key', 'payment-after-paid')
      .send({ outcome: 'success' })
      .expect(409)
      .expect(({ body }) => {
        expect(body.code).toBe('order_terminal');
      });

    const detail = await request(app.getHttpServer())
      .get(`/api/orders/${id}`)
      .expect(200);
    expect(detail.body.paymentAttempts).toHaveLength(1);
    expect(detail.body.paymentAttempts[0]).not.toHaveProperty('idempotencyKey');
  });

  it('supports zero-value payments and preserves the persisted amount and currency', async () => {
    const customer = await createCustomer('IE', 'EUR');
    const product = await createProduct({ stock: 1, gbp: 0, eur: 0 });
    const created = await createOrder(customer, product);
    const paid = await request(app.getHttpServer())
      .post(`/api/orders/${created.body.id as string}/payments`)
      .set('Idempotency-Key', 'payment-zero')
      .send({ outcome: 'success' })
      .expect(201);
    expect(paid.body.paymentAttempt).toMatchObject({
      amountMinor: '0',
      currency: 'EUR',
    });
    expect(paid.body.order.totals.totalMinor).toBe('0');
    expect(
      await prisma.product.findUniqueOrThrow({ where: { id: product.id } }),
    ).toMatchObject({ inStock: 0, reservedStock: 0 });
  });

  it('persists deterministic failed attempts without changing reservations and permits a new-key retry', async () => {
    const customer = await createCustomer();
    const product = await createProduct({ stock: 3 });
    const coupon = await createCoupon(customer.id);
    const created = await createOrder(customer, product, 2, coupon.code);
    const id = created.body.id as string;
    const before = await prisma.order.findUniqueOrThrow({ where: { id } });

    const failed = await request(app.getHttpServer())
      .post(`/api/orders/${id}/payments`)
      .set('Idempotency-Key', 'payment-failed-1')
      .send({ outcome: 'failure' })
      .expect(201);
    expect(failed.body.paymentAttempt).toMatchObject({
      status: 'failed',
      failureReason: 'simulated_failure',
      amountMinor: created.body.totals.totalMinor,
    });

    const replay = await request(app.getHttpServer())
      .post(`/api/orders/${id}/payments`)
      .set('Idempotency-Key', 'payment-failed-1')
      .send({ outcome: 'failure' })
      .expect(200);
    expect(replay.body.paymentAttempt.id).toBe(failed.body.paymentAttempt.id);
    await request(app.getHttpServer())
      .post(`/api/orders/${id}/payments`)
      .set('Idempotency-Key', 'payment-failed-1')
      .send({ outcome: 'success' })
      .expect(409);

    const pending = await prisma.order.findUniqueOrThrow({ where: { id } });
    expect(pending).toMatchObject({
      status: 'PENDING',
      paymentStatus: 'PENDING',
      expiresAt: before.expiresAt,
      paidAt: null,
    });
    expect(
      await prisma.product.findUniqueOrThrow({ where: { id: product.id } }),
    ).toMatchObject({ inStock: 3, reservedStock: 2 });
    expect(
      await prisma.discountCoupon.findUniqueOrThrow({ where: { id: coupon.id } }),
    ).toMatchObject({ usedCount: 0, reservedCount: 1 });
    expect(
      await prisma.outboxEvent.count({ where: { aggregateId: id } }),
    ).toBe(0);

    await request(app.getHttpServer())
      .post(`/api/orders/${id}/payments`)
      .set('Idempotency-Key', 'payment-success-after-failure')
      .send({ outcome: 'success' })
      .expect(201);
    expect(
      await prisma.paymentAttempt.count({ where: { orderId: id } }),
    ).toBe(2);
  });

  it('keeps concurrent duplicate and distinct successful payment requests safe', async () => {
    const customer = await createCustomer();
    const product = await createProduct({ stock: 2 });
    const duplicateOrder = await createOrder(customer, product);
    const duplicateId = duplicateOrder.body.id as string;

    const duplicates = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/orders/${duplicateId}/payments`)
        .set('Idempotency-Key', 'payment-concurrent-same')
        .send({ outcome: 'success' }),
      request(app.getHttpServer())
        .post(`/api/orders/${duplicateId}/payments`)
        .set('Idempotency-Key', 'payment-concurrent-same')
        .send({ outcome: 'success' }),
    ]);
    expect(duplicates.map((result) => result.status).sort((a, b) => a - b))
      .toEqual([200, 201]);
    expect(duplicates[0].body.paymentAttempt.id)
      .toBe(duplicates[1].body.paymentAttempt.id);
    expect(
      await prisma.paymentAttempt.count({
        where: { orderId: duplicateId, status: 'SUCCESS' },
      }),
    ).toBe(1);

    const distinctOrder = await createOrder(customer, product);
    const distinctId = distinctOrder.body.id as string;
    const distinct = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/orders/${distinctId}/payments`)
        .set('Idempotency-Key', 'payment-concurrent-a')
        .send({ outcome: 'success' }),
      request(app.getHttpServer())
        .post(`/api/orders/${distinctId}/payments`)
        .set('Idempotency-Key', 'payment-concurrent-b')
        .send({ outcome: 'success' }),
    ]);
    expect(distinct.map((result) => result.status).sort((a, b) => a - b))
      .toEqual([201, 409]);
    expect(
      await prisma.paymentAttempt.count({
        where: { orderId: distinctId, status: 'SUCCESS' },
      }),
    ).toBe(1);
  });

  it('expires overdue orders transactionally when payment is requested', async () => {
    const customer = await createCustomer();
    const product = await createProduct({ stock: 4 });
    const coupon = await createCoupon(customer.id);
    const created = await createOrder(customer, product, 2, coupon.code);
    const id = created.body.id as string;
    const now = Date.now();
    await prisma.order.update({
      where: { id },
      data: {
        createdAt: new Date(now - 60_000),
        expiresAt: new Date(now - 1_000),
      },
    });

    await request(app.getHttpServer())
      .post(`/api/orders/${id}/payments`)
      .set('Idempotency-Key', 'payment-after-expiry')
      .send({ outcome: 'success' })
      .expect(409)
      .expect(({ body }) => {
        expect(body.code).toBe('order_expired');
      });

    expect(
      await prisma.order.findUniqueOrThrow({ where: { id } }),
    ).toMatchObject({ status: 'CANCELLED', paymentStatus: 'EXPIRED' });
    expect(
      await prisma.product.findUniqueOrThrow({ where: { id: product.id } }),
    ).toMatchObject({ inStock: 4, reservedStock: 0 });
    expect(
      await prisma.discountCoupon.findUniqueOrThrow({ where: { id: coupon.id } }),
    ).toMatchObject({ usedCount: 0, reservedCount: 0 });
    expect(
      await prisma.customer.findUniqueOrThrow({ where: { id: customer.id } }),
    ).toMatchObject({ abandonedOrdersCount: 1, completedOrdersCount: 0 });
    expect(
      await prisma.paymentAttempt.count({ where: { orderId: id } }),
    ).toBe(0);
    expect(
      await prisma.outboxEvent.count({ where: { aggregateId: id } }),
    ).toBe(0);
  });

  it('polls overdue orders using independent workers without expiring future or paid orders', async () => {
    const customer = await createCustomer();
    const overdueProduct = await createProduct({ stock: 3 });
    const overdueCoupon = await createCoupon(customer.id);
    const overdue = await createOrder(
      customer,
      overdueProduct,
      1,
      overdueCoupon.code,
    );
    const overdueId = overdue.body.id as string;
    const past = Date.now() - 60_000;
    await prisma.order.update({
      where: { id: overdueId },
      data: { createdAt: new Date(past), expiresAt: new Date(past + 30_000) },
    });

    const futureProduct = await createProduct({ stock: 2 });
    const future = await createOrder(customer, futureProduct);
    const futureId = future.body.id as string;

    const workers = [
      app.get(ExpirationWorkerService),
      new ExpirationWorkerService(
        app.get(ConfigService),
        prisma,
        app.get(TransactionRunner),
        app.get(OrderExpirationService),
      ),
    ];
    workers.forEach((worker) => worker.start(15));
    try {
      await waitForOrderStatus(overdueId, 'CANCELLED');
    } finally {
      await Promise.all(workers.map((worker) => worker.stop()));
    }

    expect(
      await prisma.product.findUniqueOrThrow({
        where: { id: overdueProduct.id },
      }),
    ).toMatchObject({ inStock: 3, reservedStock: 0 });
    expect(
      await prisma.discountCoupon.findUniqueOrThrow({
        where: { id: overdueCoupon.id },
      }),
    ).toMatchObject({ usedCount: 0, reservedCount: 0 });
    expect(
      await prisma.customer.findUniqueOrThrow({ where: { id: customer.id } }),
    ).toMatchObject({ abandonedOrdersCount: 1 });
    expect(
      await prisma.order.findUniqueOrThrow({ where: { id: futureId } }),
    ).toMatchObject({ status: 'PENDING', paymentStatus: 'PENDING' });

    const paidCustomer = await createCustomer();
    const paidProduct = await createProduct({ stock: 1 });
    const paid = await createOrder(paidCustomer, paidProduct);
    const paidId = paid.body.id as string;
    await request(app.getHttpServer())
      .post(`/api/orders/${paidId}/payments`)
      .set('Idempotency-Key', 'payment-before-expiry-worker')
      .send({ outcome: 'success' })
      .expect(201);
    const paidAt = Date.now();
    await prisma.order.update({
      where: { id: paidId },
      data: {
        createdAt: new Date(paidAt - 60_000),
        expiresAt: new Date(paidAt - 1_000),
      },
    });
    const paidOrderWorker = app.get(ExpirationWorkerService);
    paidOrderWorker.start(15);
    await new Promise((resolve) => setTimeout(resolve, 40));
    await paidOrderWorker.stop();
    expect(
      await prisma.order.findUniqueOrThrow({ where: { id: paidId } }),
    ).toMatchObject({ status: 'COMPLETED', paymentStatus: 'PAID' });
  });

  it('serializes a payment racing the worker so only one expiration transition commits', async () => {
    const customer = await createCustomer();
    const product = await createProduct({ stock: 2 });
    const coupon = await createCoupon(customer.id);
    const created = await createOrder(customer, product, 1, coupon.code);
    const id = created.body.id as string;
    const past = Date.now() - 60_000;
    await prisma.order.update({
      where: { id },
      data: { createdAt: new Date(past), expiresAt: new Date(past + 30_000) },
    });
    const worker = app.get(ExpirationWorkerService);
    worker.start(10);
    try {
      const payment = await request(app.getHttpServer())
        .post(`/api/orders/${id}/payments`)
        .set('Idempotency-Key', 'payment-race-expiration')
        .send({ outcome: 'success' });
      expect(payment.status).toBe(409);
      await waitForOrderStatus(id, 'CANCELLED');
    } finally {
      await worker.stop();
    }

    expect(
      await prisma.paymentAttempt.count({ where: { orderId: id } }),
    ).toBe(0);
    expect(
      await prisma.product.findUniqueOrThrow({ where: { id: product.id } }),
    ).toMatchObject({ inStock: 2, reservedStock: 0 });
    expect(
      await prisma.discountCoupon.findUniqueOrThrow({ where: { id: coupon.id } }),
    ).toMatchObject({ usedCount: 0, reservedCount: 0 });
    expect(
      await prisma.customer.findUniqueOrThrow({ where: { id: customer.id } }),
    ).toMatchObject({ abandonedOrdersCount: 1, completedOrdersCount: 0 });
  });

  it('does not accept a payment whose order lock is released after its deadline', async () => {
    const customer = await createCustomer();
    const product = await createProduct({ stock: 1 });
    const created = await createOrder(customer, product);
    const id = created.body.id as string;
    const futureDeadline = Date.now() + 100;
    await prisma.order.update({
      where: { id },
      data: {
        createdAt: new Date(futureDeadline - 60_000),
        expiresAt: new Date(futureDeadline),
      },
    });

    let signalLocked!: () => void;
    let releaseLock!: () => void;
    const locked = new Promise<void>((resolve) => {
      signalLocked = resolve;
    });
    const lockRelease = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const lockTransaction = prisma.$transaction(async (transaction) => {
      await transaction.$queryRaw`
        SELECT id FROM orders WHERE id = ${id}::uuid FOR UPDATE
      `;
      signalLocked();
      await lockRelease;
    });
    await locked;
    const paymentRequest = request(app.getHttpServer())
      .post(`/api/orders/${id}/payments`)
      .set('Idempotency-Key', 'payment-waited-past-deadline')
      .send({ outcome: 'success' });
    const paymentResponse = paymentRequest.then((response) => response);
    await new Promise((resolve) => setTimeout(resolve, 150));
    releaseLock();
    await lockTransaction;
    const response = await paymentResponse;
    expect(response.status).toBe(409);
    expect(response.body.code).toBe('order_expired');
    expect(
      await prisma.order.findUniqueOrThrow({ where: { id } }),
    ).toMatchObject({ status: 'CANCELLED', paymentStatus: 'EXPIRED' });
  });

  it('rolls back payment, inventory, coupon, counter and outbox writes together', async () => {
    const customer = await createCustomer();
    const product = await createProduct({ stock: 3 });
    const coupon = await createCoupon(customer.id);
    const created = await createOrder(customer, product, 2, coupon.code);
    const id = created.body.id as string;
    const inventory = app.get(InventoryService);
    const consume = inventory.consumeReservation.bind(inventory);
    vi.spyOn(inventory, 'consumeReservation').mockImplementation(
      async (...args) => {
        await consume(...args);
        throw new Error('Controlled payment failure after inventory update');
      },
    );

    await request(app.getHttpServer())
      .post(`/api/orders/${id}/payments`)
      .set('Idempotency-Key', 'payment-rollback')
      .send({ outcome: 'success' })
      .expect(500);

    expect(
      await prisma.order.findUniqueOrThrow({ where: { id } }),
    ).toMatchObject({ status: 'PENDING', paymentStatus: 'PENDING' });
    expect(
      await prisma.paymentAttempt.count({ where: { orderId: id } }),
    ).toBe(0);
    expect(
      await prisma.product.findUniqueOrThrow({ where: { id: product.id } }),
    ).toMatchObject({ inStock: 3, reservedStock: 2 });
    expect(
      await prisma.discountCoupon.findUniqueOrThrow({ where: { id: coupon.id } }),
    ).toMatchObject({ usedCount: 0, reservedCount: 1 });
    expect(
      await prisma.customer.findUniqueOrThrow({ where: { id: customer.id } }),
    ).toMatchObject({ completedOrdersCount: 0, abandonedOrdersCount: 0 });
    expect(
      await prisma.outboxEvent.count({ where: { aggregateId: id } }),
    ).toBe(0);
  });

  it('validates payment request, idempotency key and order UUID', async () => {
    await request(app.getHttpServer())
      .post('/api/orders/not-a-uuid/payments')
      .set('Idempotency-Key', 'invalid-payment')
      .send({ outcome: 'success' })
      .expect(400);

    const customer = await createCustomer();
    const product = await createProduct();
    const created = await createOrder(customer, product);
    const id = created.body.id as string;
    await request(app.getHttpServer())
      .post(`/api/orders/${id}/payments`)
      .send({ outcome: 'success' })
      .expect(400);
    await request(app.getHttpServer())
      .post(`/api/orders/${id}/payments`)
      .set('Idempotency-Key', 'invalid-body')
      .send({ outcome: 'unknown', amountMinor: '1' })
      .expect(400);
    await request(app.getHttpServer())
      .post(`/api/orders/${id}/payments`)
      .set('Idempotency-Key', 'x'.repeat(256))
      .send({ outcome: 'success' })
      .expect(400);
  });

  it('refunds a paid order once, restores only physical inventory, and preserves history', async () => {
    const customer = await createCustomer();
    const product = await createProduct({ stock: 5 });
    const coupon = await createCoupon(customer.id, { discountPercentage: 10 });
    const created = await createOrder(customer, product, 2, coupon.code);
    const id = created.body.id as string;
    await request(app.getHttpServer())
      .post(`/api/orders/${id}/payments`)
      .set('Idempotency-Key', 'refund-payment')
      .send({ outcome: 'success' })
      .expect(201);
    const paidAttempt = await prisma.paymentAttempt.findFirstOrThrow({
      where: { orderId: id, status: 'SUCCESS' },
    });
    const paidOutbox = await prisma.outboxEvent.findFirstOrThrow({
      where: { aggregateId: id, eventType: 'ORDER_PAID' },
    });

    const refunded = await request(app.getHttpServer())
      .post(`/api/orders/${id}/refund`)
      .set('Idempotency-Key', 'refund-full-1')
      .send({})
      .expect(201);
    expect(refunded.body).toMatchObject({
      refund: {
        orderId: id,
        paymentAttemptId: paidAttempt.id,
        amountMinor: created.body.totals.totalMinor,
        currency: 'GBP',
      },
      order: {
        id,
        status: 'refunded',
        paymentStatus: 'refunded',
        refund: {
          paymentAttemptId: paidAttempt.id,
          amountMinor: created.body.totals.totalMinor,
        },
      },
    });
    expect(Date.parse(refunded.body.order.refundedAt)).toBeGreaterThan(0);

    const [persistedProduct, persistedCoupon, persistedCustomer, savedRefund] =
      await Promise.all([
        prisma.product.findUniqueOrThrow({ where: { id: product.id } }),
        prisma.discountCoupon.findUniqueOrThrow({ where: { id: coupon.id } }),
        prisma.customer.findUniqueOrThrow({ where: { id: customer.id } }),
        prisma.refund.findUniqueOrThrow({ where: { orderId: id } }),
      ]);
    expect(persistedProduct).toMatchObject({ inStock: 5, reservedStock: 0 });
    expect(persistedCoupon).toMatchObject({ usedCount: 1, reservedCount: 0 });
    expect(persistedCustomer).toMatchObject({
      completedOrdersCount: 1,
      abandonedOrdersCount: 0,
    });
    expect(savedRefund.amountMinor).toBe(paidAttempt.amountMinor);
    expect(savedRefund.currency).toBe(paidAttempt.currency);
    expect(
      await prisma.paymentAttempt.findUniqueOrThrow({
        where: { id: paidAttempt.id },
      }),
    ).toEqual(paidAttempt);
    expect(
      await prisma.outboxEvent.findUniqueOrThrow({
        where: { id: paidOutbox.id },
      }),
    ).toEqual(paidOutbox);

    const replay = await request(app.getHttpServer())
      .post(`/api/orders/${id}/refund`)
      .set('Idempotency-Key', 'refund-full-1')
      .send({})
      .expect(200);
    expect(replay.body.refund.id).toBe(refunded.body.refund.id);
    await request(app.getHttpServer())
      .post(`/api/orders/${id}/refund`)
      .set('Idempotency-Key', 'refund-full-2')
      .send({})
      .expect(409)
      .expect(({ body }) => {
        expect(body.code).toBe('refund_already_exists');
      });

    const detail = await request(app.getHttpServer())
      .get(`/api/orders/${id}`)
      .expect(200);
    expect(detail.body).toMatchObject({
      status: 'refunded',
      refund: { id: refunded.body.refund.id },
      refundedAt: refunded.body.order.refundedAt,
    });
  });

  it('replays order creation and payment with the full persisted order representation', async () => {
    const customer = await createCustomer();
    const product = await createProduct({ stock: 3 });
    const body = createRequest(customer.email, [
      { productId: product.id, quantity: 1 },
    ]);
    const created = await request(app.getHttpServer())
      .post('/api/orders')
      .set('Idempotency-Key', 'integration-full-replay-order')
      .send(body)
      .expect(201);
    const id = created.body.id as string;
    orderIds.push(id);

    await request(app.getHttpServer())
      .post(`/api/orders/${id}/payments`)
      .set('Idempotency-Key', 'integration-full-replay-failed-payment')
      .send({ outcome: 'failure' })
      .expect(201);
    const paid = await request(app.getHttpServer())
      .post(`/api/orders/${id}/payments`)
      .set('Idempotency-Key', 'integration-full-replay-paid-payment')
      .send({ outcome: 'success' })
      .expect(201);
    const refunded = await request(app.getHttpServer())
      .post(`/api/orders/${id}/refund`)
      .set('Idempotency-Key', 'integration-full-replay-refund')
      .send({})
      .expect(201);
    const detail = await request(app.getHttpServer())
      .get(`/api/orders/${id}`)
      .expect(200);

    const createReplay = await request(app.getHttpServer())
      .post('/api/orders')
      .set('Idempotency-Key', 'integration-full-replay-order')
      .send(body)
      .expect(200);
    expect(createReplay.body).toEqual(detail.body);
    expect(createReplay.body.paymentAttempts).toHaveLength(2);
    expect(createReplay.body.refund).toEqual(refunded.body.refund);

    const paymentReplay = await request(app.getHttpServer())
      .post(`/api/orders/${id}/payments`)
      .set('Idempotency-Key', 'integration-full-replay-paid-payment')
      .send({ outcome: 'success' })
      .expect(200);
    expect(paymentReplay.body.paymentAttempt.id).toBe(
      paid.body.paymentAttempt.id,
    );
    expect(paymentReplay.body.order).toEqual(detail.body);
    expect(paymentReplay.body.order.paymentAttempts).toHaveLength(2);
    expect(paymentReplay.body.order.refund).toEqual(refunded.body.refund);
  });

  it('allows zero-value refunds but rejects pending and expired orders', async () => {
    const customer = await createCustomer();
    const zeroProduct = await createProduct({ stock: 1, gbp: 0, eur: 0 });
    const zeroOrder = await createOrder(customer, zeroProduct);
    await request(app.getHttpServer())
      .post(`/api/orders/${zeroOrder.body.id as string}/payments`)
      .set('Idempotency-Key', 'zero-refund-payment')
      .send({ outcome: 'success' })
      .expect(201);
    const zeroRefund = await request(app.getHttpServer())
      .post(`/api/orders/${zeroOrder.body.id as string}/refund`)
      .set('Idempotency-Key', 'zero-refund')
      .send({})
      .expect(201);
    expect(zeroRefund.body.refund.amountMinor).toBe('0');

    const pendingProduct = await createProduct();
    const pending = await createOrder(customer, pendingProduct);
    await request(app.getHttpServer())
      .post(`/api/orders/${pending.body.id as string}/refund`)
      .set('Idempotency-Key', 'pending-refund')
      .send({})
      .expect(409)
      .expect(({ body }) => {
        expect(body.code).toBe('refund_not_allowed');
      });

    const expiredProduct = await createProduct();
    const expired = await createOrder(customer, expiredProduct);
    const expiredId = expired.body.id as string;
    const past = Date.now() - 60_000;
    await prisma.order.update({
      where: { id: expiredId },
      data: { createdAt: new Date(past), expiresAt: new Date(past + 30_000) },
    });
    await request(app.getHttpServer())
      .post(`/api/orders/${expiredId}/payments`)
      .set('Idempotency-Key', 'expired-before-refund')
      .send({ outcome: 'failure' })
      .expect(409);
    await request(app.getHttpServer())
      .post(`/api/orders/${expiredId}/refund`)
      .set('Idempotency-Key', 'expired-refund')
      .send({})
      .expect(409);
  });

  it('serializes concurrent refund requests and payment-versus-refund mutations', async () => {
    const customer = await createCustomer();
    const product = await createProduct({ stock: 4 });
    const created = await createOrder(customer, product);
    const orderId = created.body.id as string;
    await request(app.getHttpServer())
      .post(`/api/orders/${orderId}/payments`)
      .set('Idempotency-Key', 'concurrent-refund-payment')
      .send({ outcome: 'success' })
      .expect(201);

    const refunds = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/orders/${orderId}/refund`)
        .set('Idempotency-Key', 'concurrent-refund-a')
        .send({}),
      request(app.getHttpServer())
        .post(`/api/orders/${orderId}/refund`)
        .set('Idempotency-Key', 'concurrent-refund-b')
        .send({}),
    ]);
    expect(refunds.map((result) => result.status).sort((a, b) => a - b))
      .toEqual([201, 409]);
    expect(await prisma.refund.count({ where: { orderId } })).toBe(1);
    expect(
      await prisma.product.findUniqueOrThrow({ where: { id: product.id } }),
    ).toMatchObject({ inStock: 4, reservedStock: 0 });

    const raceProduct = await createProduct({ stock: 1 });
    const raceOrder = await createOrder(customer, raceProduct);
    const raceId = raceOrder.body.id as string;
    const race = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/orders/${raceId}/payments`)
        .set('Idempotency-Key', 'payment-refund-race')
        .send({ outcome: 'success' }),
      request(app.getHttpServer())
        .post(`/api/orders/${raceId}/refund`)
        .set('Idempotency-Key', 'refund-payment-race')
        .send({}),
    ]);
    expect(race[0].status).toBe(201);
    expect([201, 409]).toContain(race[1].status);
    const finalOrder = await prisma.order.findUniqueOrThrow({
      where: { id: raceId },
    });
    expect(['COMPLETED', 'REFUNDED']).toContain(finalOrder.status);
    expect(await prisma.refund.count({ where: { orderId: raceId } })).toBe(
      finalOrder.status === 'REFUNDED' ? 1 : 0,
    );
    expect(
      await prisma.product.findUniqueOrThrow({ where: { id: raceProduct.id } }),
    ).toMatchObject({
      inStock: finalOrder.status === 'REFUNDED' ? 1 : 0,
      reservedStock: 0,
    });
  });

  it('rolls back refund and inventory restoration together on failure', async () => {
    const customer = await createCustomer();
    const product = await createProduct({ stock: 3 });
    const created = await createOrder(customer, product, 2);
    const id = created.body.id as string;
    await request(app.getHttpServer())
      .post(`/api/orders/${id}/payments`)
      .set('Idempotency-Key', 'refund-rollback-payment')
      .send({ outcome: 'success' })
      .expect(201);

    const inventory = app.get(InventoryService);
    const restore = inventory.restoreRefundInventory.bind(inventory);
    vi.spyOn(inventory, 'restoreRefundInventory').mockImplementation(
      async (...args) => {
        await restore(...args);
        throw new Error('Controlled refund failure after inventory update');
      },
    );
    await request(app.getHttpServer())
      .post(`/api/orders/${id}/refund`)
      .set('Idempotency-Key', 'refund-rollback')
      .send({})
      .expect(500);

    expect(
      await prisma.order.findUniqueOrThrow({ where: { id } }),
    ).toMatchObject({ status: 'COMPLETED', paymentStatus: 'PAID', refundedAt: null });
    expect(await prisma.refund.count({ where: { orderId: id } })).toBe(0);
    expect(
      await prisma.product.findUniqueOrThrow({ where: { id: product.id } }),
    ).toMatchObject({ inStock: 1, reservedStock: 0 });
  });

  it('validates the refund endpoint idempotency key, UUID and empty body', async () => {
    await request(app.getHttpServer())
      .post('/api/orders/not-a-uuid/refund')
      .set('Idempotency-Key', 'invalid-refund')
      .send({})
      .expect(400);
    const customer = await createCustomer();
    const product = await createProduct();
    const created = await createOrder(customer, product);
    const id = created.body.id as string;
    await request(app.getHttpServer())
      .post(`/api/orders/${id}/refund`)
      .set('Idempotency-Key', 'unexpected-refund-field')
      .send({ amountMinor: '1' })
      .expect(400);
    await request(app.getHttpServer())
      .post(`/api/orders/${id}/refund`)
      .send({})
      .expect(400);
  });

  it('creates eligible backorder requests with one immutable outbox event', async () => {
    const customer = await createCustomer();
    const product = await createProduct({
      stock: 0,
      allowBackorder: true,
    });
    const before = await Promise.all([
      prisma.product.findUniqueOrThrow({ where: { id: product.id } }),
      prisma.customer.findUniqueOrThrow({ where: { id: customer.id } }),
      prisma.order.count({ where: { customerId: customer.id } }),
      prisma.paymentAttempt.count(),
      prisma.discountCoupon.count({ where: { customerId: customer.id } }),
    ]);
    const created = await createBackorder(
      customer.email,
      product.id.toUpperCase(),
      2,
      'backorder-create-1',
      '  Interested in delivery when available.  ',
    );
    expect(created.body).toMatchObject({
      customerEmail: customer.email,
      productId: product.id,
      productName: product.name,
      quantity: 2,
      comment: 'Interested in delivery when available.',
      status: 'pending_review',
    });

    const event = await prisma.outboxEvent.findFirstOrThrow({
      where: {
        aggregateId: created.body.id as string,
        eventType: 'BACKORDER_REQUEST_CREATED',
      },
    });
    expect(event.status).toBe('PENDING');
    expect(event.maxAttempts).toBe(
      Number(process.env.EMAIL_MAX_ATTEMPTS ?? 5),
    );
    expect(event.payload).toMatchObject({
      backorderRequestId: created.body.id,
      customerName: customer.name,
      customerEmail: customer.email,
      productName: product.name,
      quantity: 2,
      notification: {
        responseTimeBusinessDays: { minimum: 2, maximum: 3 },
        paymentTaken: false,
        guarantees: {
          availability: false,
          price: false,
          delivery: false,
        },
      },
    });

    const after = await Promise.all([
      prisma.product.findUniqueOrThrow({ where: { id: product.id } }),
      prisma.customer.findUniqueOrThrow({ where: { id: customer.id } }),
      prisma.order.count({ where: { customerId: customer.id } }),
      prisma.paymentAttempt.count(),
      prisma.discountCoupon.count({ where: { customerId: customer.id } }),
    ]);
    expect(after[0]).toMatchObject({
      inStock: before[0].inStock,
      reservedStock: before[0].reservedStock,
    });
    expect(after[1]).toMatchObject({
      completedOrdersCount: before[1].completedOrdersCount,
      abandonedOrdersCount: before[1].abandonedOrdersCount,
    });
    expect(after.slice(2)).toEqual(before.slice(2));
  });

  it('replays equivalent normalized backorders and rejects conflicting key reuse', async () => {
    const customer = await createCustomer();
    const product = await createProduct({ stock: 0, allowBackorder: true });
    const created = await createBackorder(
      customer.email,
      product.id,
      3,
      'backorder-idempotency',
      ' same comment ',
    );
    const replay = await request(app.getHttpServer())
      .post('/api/backorder-requests')
      .set('Idempotency-Key', 'backorder-idempotency')
      .send(
        backorderRequest(
          customer.email.toUpperCase(),
          product.id.toUpperCase(),
          3,
          'same comment',
        ),
      )
      .expect(200);
    expect(replay.body.id).toBe(created.body.id);
    await request(app.getHttpServer())
      .post('/api/backorder-requests')
      .set('Idempotency-Key', 'backorder-idempotency')
      .send(backorderRequest(customer.email, product.id, 4))
      .expect(409)
      .expect(({ body }) => {
        expect(body.code).toBe('idempotency_conflict');
      });
    expect(
      await prisma.backorderRequest.count({
        where: { customerId: customer.id },
      }),
    ).toBe(1);
    expect(
      await prisma.outboxEvent.count({
        where: {
          aggregateId: created.body.id as string,
          eventType: 'BACKORDER_REQUEST_CREATED',
        },
      }),
    ).toBe(1);
  });

  it('rejects invalid customer, product, quantity, eligibility and available stock', async () => {
    const customer = await createCustomer();
    const eligible = await createProduct({ stock: 0, allowBackorder: true });
    const noBackorder = await createProduct({ stock: 0 });
    const available = await createProduct({ stock: 1, allowBackorder: true });
    const post = (
      key: string,
      body: ReturnType<typeof backorderRequest>,
    ) =>
      request(app.getHttpServer())
        .post('/api/backorder-requests')
        .set('Idempotency-Key', key)
        .send(body);

    await post(
      'backorder-unknown-customer',
      backorderRequest('unknown-backorder@example.com', eligible.id, 1),
    ).expect(404);
    await post(
      'backorder-unknown-product',
      backorderRequest(customer.email, '00000000-0000-4000-8000-000000000999', 1),
    ).expect(404);
    await post(
      'backorder-invalid-quantity',
      backorderRequest(customer.email, eligible.id, 101),
    ).expect(400);
    await post(
      'backorder-no-policy',
      backorderRequest(customer.email, noBackorder.id, 1),
    )
      .expect(409)
      .expect(({ body }) => {
        expect(body.code).toBe('backorder_not_allowed');
      });
    await post(
      'backorder-product-available',
      backorderRequest(customer.email, available.id, 1),
    )
      .expect(409)
      .expect(({ body }) => {
        expect(body.code).toBe('product_available');
      });
    await post(
      'backorder-invalid-fields',
      { ...backorderRequest(customer.email, eligible.id, 1), price: 99 },
    ).expect(400);
    await post(
      'backorder-comment-too-long',
      backorderRequest(customer.email, eligible.id, 1, 'x'.repeat(1001)),
    ).expect(400);
    await request(app.getHttpServer())
      .post('/api/backorder-requests')
      .send(backorderRequest(customer.email, eligible.id, 1))
      .expect(400);
  });

  it('supports the partial-shortage workflow after reserving available units', async () => {
    const customer = await createCustomer();
    const product = await createProduct({
      stock: 2,
      allowBackorder: true,
    });
    const order = await createOrder(customer, product, 2);
    const requestResponse = await createBackorder(
      customer.email,
      product.id,
      3,
      'backorder-partial-shortage',
    );
    expect(order.body.status).toBe('pending');
    expect(requestResponse.body.quantity).toBe(3);
    expect(
      await prisma.product.findUniqueOrThrow({ where: { id: product.id } }),
    ).toMatchObject({ inStock: 2, reservedStock: 2 });
  });

  it('rechecks backorder availability after waiting for the product lock', async () => {
    const customer = await createCustomer();
    const product = await createProduct({ stock: 0, allowBackorder: true });
    let signalLocked!: () => void;
    let allowUpdate!: () => void;
    const locked = new Promise<void>((resolve) => {
      signalLocked = resolve;
    });
    const updateAvailability = new Promise<void>((resolve) => {
      allowUpdate = resolve;
    });
    const holdingTransaction = prisma.$transaction(async (transaction) => {
      await transaction.$queryRaw`
        SELECT id FROM products WHERE id = ${product.id}::uuid FOR UPDATE
      `;
      signalLocked();
      await updateAvailability;
      await transaction.product.update({
        where: { id: product.id },
        data: { inStock: 1 },
      });
    });
    await locked;
    const waitingRequest = request(app.getHttpServer())
      .post('/api/backorder-requests')
      .set('Idempotency-Key', 'backorder-changed-availability')
      .send(backorderRequest(customer.email, product.id, 1));
    const responsePromise = waitingRequest.then((result) => result);
    await new Promise((resolve) => setTimeout(resolve, 50));
    allowUpdate();
    await holdingTransaction;
    const response = await responsePromise;
    expect(response.status).toBe(409);
    expect(response.body.code).toBe('product_available');
    expect(
      await prisma.backorderRequest.count({
        where: { customerId: customer.id },
      }),
    ).toBe(0);
  });

  it('keeps concurrent duplicate backorder submissions idempotent', async () => {
    const customer = await createCustomer();
    const product = await createProduct({ stock: 0, allowBackorder: true });
    const body = backorderRequest(customer.email, product.id, 2);
    const responses = await Promise.all([
      request(app.getHttpServer())
        .post('/api/backorder-requests')
        .set('Idempotency-Key', 'backorder-concurrent')
        .send(body),
      request(app.getHttpServer())
        .post('/api/backorder-requests')
        .set('Idempotency-Key', 'backorder-concurrent')
        .send(body),
    ]);
    expect(responses.map((result) => result.status).sort((a, b) => a - b))
      .toEqual([200, 201]);
    expect(responses[0].body.id).toBe(responses[1].body.id);
    expect(
      await prisma.backorderRequest.count({
        where: { customerId: customer.id },
      }),
    ).toBe(1);
    expect(
      await prisma.outboxEvent.count({
        where: {
          aggregateId: responses[0].body.id as string,
          eventType: 'BACKORDER_REQUEST_CREATED',
        },
      }),
    ).toBe(1);
  });

  it('rolls back backorder persistence when its outbox write fails', async () => {
    const customer = await createCustomer();
    const product = await createProduct({ stock: 0, allowBackorder: true });
    const existingEventCount = await prisma.outboxEvent.count({
      where: { eventType: 'BACKORDER_REQUEST_CREATED' },
    });
    const service = app.get(BackordersService);
    const persist = service.persistOutboxEvent.bind(service);
    vi.spyOn(service, 'persistOutboxEvent').mockImplementation(
      async (...args) => {
        await persist(...args);
        throw new Error('Controlled backorder outbox failure');
      },
    );
    await request(app.getHttpServer())
      .post('/api/backorder-requests')
      .set('Idempotency-Key', 'backorder-outbox-rollback')
      .send(backorderRequest(customer.email, product.id, 1))
      .expect(500);
    expect(
      await prisma.backorderRequest.count({
        where: { customerId: customer.id },
      }),
    ).toBe(0);
    expect(
      await prisma.outboxEvent.count({
        where: { eventType: 'BACKORDER_REQUEST_CREATED' },
      }),
    ).toBe(existingEventCount);
  });

  it('lists, filters and returns persisted backorder details', async () => {
    const customer = await createCustomer();
    const product = await createProduct({ stock: 0, allowBackorder: true });
    const created = await createBackorder(
      customer.email,
      product.id,
      2,
      'backorder-list-detail',
    );
    const list = await request(app.getHttpServer())
      .get(
        `/api/backorder-requests?email=${encodeURIComponent(customer.email)}&page=1&limit=1`,
      )
      .expect(200);
    expect(list.body).toMatchObject({
      page: 1,
      limit: 1,
      total: 1,
      items: [{ id: created.body.id, status: 'pending_review' }],
    });
    const detail = await request(app.getHttpServer())
      .get(`/api/backorder-requests/${created.body.id as string}`)
      .expect(200);
    expect(detail.body).toEqual(created.body);
    await request(app.getHttpServer())
      .get('/api/backorder-requests/not-a-uuid')
      .expect(400);
    await request(app.getHttpServer())
      .get('/api/backorder-requests/00000000-0000-4000-8000-000000000000')
      .expect(404);
    await request(app.getHttpServer())
      .get('/api/backorder-requests?page=0')
      .expect(400);
  });

  it('keeps business state unchanged when payment or backorder notification delivery fails', async () => {
    const customer = await createCustomer();
    const paidProduct = await createProduct({ stock: 3, gbp: 1_000 });
    const order = await createOrder(customer, paidProduct);
    const orderId = order.body.id as string;
    await request(app.getHttpServer())
      .post(`/api/orders/${orderId}/payments`)
      .set('Idempotency-Key', 'notification-isolation-payment')
      .send({ outcome: 'success' })
      .expect(201);
    const paidEvent = await prisma.outboxEvent.findFirstOrThrow({
      where: { aggregateId: orderId, eventType: 'ORDER_PAID' },
    });

    vi.spyOn(app.get(EmailSender), 'send').mockRejectedValue(
      new TemporaryEmailDeliveryError(),
    );
    await app
      .get(OutboxNotificationService)
      .processNext(paidEvent.id);

    const [persistedOrder, persistedProduct, persistedCustomer] =
      await Promise.all([
        prisma.order.findUniqueOrThrow({ where: { id: orderId } }),
        prisma.product.findUniqueOrThrow({ where: { id: paidProduct.id } }),
        prisma.customer.findUniqueOrThrow({ where: { id: customer.id } }),
      ]);
    expect(persistedOrder).toMatchObject({
      status: 'COMPLETED',
      paymentStatus: 'PAID',
    });
    expect(persistedProduct).toMatchObject({ inStock: 2, reservedStock: 0 });
    expect(persistedCustomer.completedOrdersCount).toBe(1);

    const backorderProduct = await createProduct({
      stock: 0,
      reserved: 0,
      allowBackorder: true,
    });
    const backorder = await createBackorder(
      customer.email,
      backorderProduct.id,
      2,
      'notification-isolation-backorder',
    );
    const backorderEvent = await prisma.outboxEvent.findFirstOrThrow({
      where: {
        aggregateId: backorder.body.id as string,
        eventType: 'BACKORDER_REQUEST_CREATED',
      },
    });
    await app.get(OutboxNotificationService).processNext(backorderEvent.id);
    const persistedBackorder = await prisma.backorderRequest.findUniqueOrThrow({
      where: { id: backorder.body.id as string },
    });
    expect(persistedBackorder.status).toBe('PENDING_REVIEW');
  });
});
