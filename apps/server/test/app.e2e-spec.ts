import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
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
  });

  it('/ (GET)', () => {
    return request(app.getHttpServer())
      .get('/api')
      .expect(200)
      .expect('Hello World!');
  });

  it('/api/health (GET)', () => {
    return request(app.getHttpServer())
      .get('/api/health')
      .expect(200)
      .expect({
        status: 'ok',
        database: 'connected',
      });
  });

  it('looks up a customer using a trimmed, case-insensitive email', () => {
    return request(app.getHttpServer())
      .post('/api/customers/lookup')
      .send({ email: '  JOHN@EXAMPLE.COM  ' })
      .expect(200)
      .expect({
        name: 'John Smith',
        email: 'john@example.com',
        deliveryCountry: 'GB',
        orderCurrency: 'GBP',
      });
  });

  it('returns 404 for an unknown customer and 400 for invalid input', async () => {
    await request(app.getHttpServer())
      .post('/api/customers/lookup')
      .send({ email: 'unknown@example.com' })
      .expect(404);

    await request(app.getHttpServer())
      .post('/api/customers/lookup')
      .send({ email: 'not-an-email' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/customers/lookup')
      .send({ email: 'john@example.com', unexpected: true })
      .expect(400);
  });

  it('lists products with their public catalogue fields', () => {
    return request(app.getHttpServer())
      .get('/api/products')
      .expect(200)
      .expect((response) => {
        const products: unknown = response.body;
        if (!Array.isArray(products) || products.length === 0) {
          throw new Error('Expected a non-empty product catalogue');
        }

        const firstProduct = products[0] as Record<string, unknown>;
        expect(Object.keys(firstProduct).sort()).toEqual(
          [
            'id',
            'name',
            'shortDescription',
            'category',
            'inStock',
            'reservedStock',
            'availableStock',
            'allowSellingWhenOutOfStock',
            'availability',
            'priceList',
          ].sort(),
        );
      });
  });

  it('returns product details, 404 for unknown IDs, and 400 for malformed IDs', async () => {
    await request(app.getHttpServer())
      .get('/api/products/00000000-0000-4000-8000-000000000101')
      .expect(200)
      .expect((response) => {
        expect(response.body).toMatchObject({
          id: '00000000-0000-4000-8000-000000000101',
          name: 'Office Chair',
          category: 'furniture',
        });
      });

    await request(app.getHttpServer())
      .get('/api/products/00000000-0000-4000-8000-000000000999')
      .expect(404);

    await request(app.getHttpServer())
      .get('/api/products/not-a-uuid')
      .expect(400);
  });

  it('returns a detailed order quote using stored prices, country and coupon', () => {
    return request(app.getHttpServer())
      .post('/api/orders/quote')
      .send({
        email: ' JOHN@EXAMPLE.COM ',
        items: [
          {
            productId: '00000000-0000-4000-8000-000000000101',
            quantity: 2,
          },
        ],
        couponCode: ' welcome10 ',
      })
      .expect(200)
      .expect((response) => {
        expect(response.body).toMatchObject({
          deliveryCountry: 'GB',
          currency: 'GBP',
          couponCode: 'WELCOME10',
          items: [
            {
              productId: '00000000-0000-4000-8000-000000000101',
              productName: 'Office Chair',
              originalCurrency: 'GBP',
              originalUnitPriceMinor: '12000',
              priceSource: 'direct',
              subtotalMinor: '24000',
              discountPercentage: 10,
              discountMinor: '2400',
              vatRate: 20,
              vatMinor: '4320',
              totalMinor: '25920',
            },
          ],
          totals: {
            subtotalMinor: '24000',
            discountMinor: '2400',
            vatMinor: '4320',
            totalMinor: '25920',
          },
        });
      });
  });

  it('merges duplicate quote items and returns machine-readable validation errors', async () => {
    await request(app.getHttpServer())
      .post('/api/orders/quote')
      .send({
        email: 'john@example.com',
        items: [
          {
            productId: '00000000-0000-4000-8000-000000000101',
            quantity: 1,
          },
          {
            productId: '00000000-0000-4000-8000-000000000101',
            quantity: 2,
          },
        ],
      })
      .expect(200)
      .expect((response) => {
        expect(response.body.items).toHaveLength(1);
        expect(response.body.items[0].quantity).toBe(3);
      });

    await request(app.getHttpServer())
      .post('/api/orders/quote')
      .send({
        email: 'john@example.com',
        items: [
          {
            productId: '00000000-0000-4000-8000-000000000101',
            quantity: 0,
          },
        ],
      })
      .expect(400)
      .expect(({ body }) => {
        expect(body.code).toBe('invalid_request');
      });

    await request(app.getHttpServer())
      .post('/api/orders/quote')
      .send({ email: 'john@example.com', items: [] })
      .expect(400)
      .expect(({ body }) => {
        expect(body.code).toBe('invalid_request');
      });

    await request(app.getHttpServer())
      .post('/api/orders/quote')
      .send({
        email: 'john@example.com',
        items: [
          {
            productId: '00000000-0000-4000-8000-000000000101',
            quantity: 1,
          },
        ],
        clientPrice: 1,
      })
      .expect(400)
      .expect(({ body }) => {
        expect(body.code).toBe('invalid_request');
      });
  });

  it('returns machine-readable errors for unknown and unavailable quote inputs', async () => {
    await request(app.getHttpServer())
      .post('/api/orders/quote')
      .send({
        email: 'unknown@example.com',
        items: [
          {
            productId: '00000000-0000-4000-8000-000000000101',
            quantity: 1,
          },
        ],
      })
      .expect(404)
      .expect(({ body }) => {
        expect(body.code).toBe('customer_not_found');
      });

    await request(app.getHttpServer())
      .post('/api/orders/quote')
      .send({
        email: 'john@example.com',
        items: [
          {
            productId: '00000000-0000-4000-8000-000000000999',
            quantity: 1,
          },
        ],
      })
      .expect(404)
      .expect(({ body }) => {
        expect(body.code).toBe('product_not_found');
      });

    await request(app.getHttpServer())
      .post('/api/orders/quote')
      .send({
        email: 'john@example.com',
        items: [
          {
            productId: '00000000-0000-4000-8000-000000000105',
            quantity: 1,
          },
        ],
      })
      .expect(409)
      .expect(({ body }) => {
        expect(body.code).toBe('product_unavailable');
      });

    await request(app.getHttpServer())
      .post('/api/orders/quote')
      .send({
        email: 'john@example.com',
        items: [
          {
            productId: '00000000-0000-4000-8000-000000000107',
            quantity: 2,
          },
        ],
      })
      .expect(409)
      .expect(({ body }) => {
        expect(body.code).toBe('insufficient_stock');
      });

    await request(app.getHttpServer())
      .post('/api/orders/quote')
      .send({
        email: 'john@example.com',
        items: [
          {
            productId: '00000000-0000-4000-8000-000000000101',
            quantity: 1,
          },
        ],
        couponCode: 'NOT-A-COUPON',
      })
      .expect(400)
      .expect(({ body }) => {
        expect(body.code).toBe('coupon_invalid');
      });
  });

  it('does not mutate orders, stock, customer counters or coupon state when quoting', async () => {
    const prisma = app.get(PrismaService);
    const customerId = (
      await prisma.customer.findUniqueOrThrow({
        where: { email: 'john@example.com' },
        select: { id: true },
      })
    ).id;
    const before = await Promise.all([
      prisma.customer.findUniqueOrThrow({
        where: { email: 'john@example.com' },
        select: { completedOrdersCount: true, abandonedOrdersCount: true },
      }),
      prisma.product.findUniqueOrThrow({
        where: { id: '00000000-0000-4000-8000-000000000101' },
        select: { inStock: true, reservedStock: true },
      }),
      prisma.discountCoupon.findUniqueOrThrow({
        where: {
          customerId_code: {
            customerId,
            code: 'WELCOME10',
          },
        },
        select: { usedCount: true, reservedCount: true },
      }),
      prisma.order.count(),
      prisma.paymentAttempt.count(),
      prisma.outboxEvent.count(),
    ]);

    await request(app.getHttpServer())
      .post('/api/orders/quote')
      .send({
        email: 'john@example.com',
        items: [
          {
            productId: '00000000-0000-4000-8000-000000000101',
            quantity: 1,
          },
        ],
        couponCode: 'WELCOME10',
      })
      .expect(200);

    const after = await Promise.all([
      prisma.customer.findUniqueOrThrow({
        where: { email: 'john@example.com' },
        select: { completedOrdersCount: true, abandonedOrdersCount: true },
      }),
      prisma.product.findUniqueOrThrow({
        where: { id: '00000000-0000-4000-8000-000000000101' },
        select: { inStock: true, reservedStock: true },
      }),
      prisma.discountCoupon.findUniqueOrThrow({
        where: {
          customerId_code: {
            customerId,
            code: 'WELCOME10',
          },
        },
        select: { usedCount: true, reservedCount: true },
      }),
      prisma.order.count(),
      prisma.paymentAttempt.count(),
      prisma.outboxEvent.count(),
    ]);

    expect(after).toEqual(before);
  });

  afterEach(async () => {
    await app.close();
  });
});
