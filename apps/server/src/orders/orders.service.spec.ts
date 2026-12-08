import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';

import { BusinessException } from '../common/business-exception.js';
import { CustomersService } from '../customers/customers.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { OrderQuoteDto } from './dto/order-quote.dto.js';
import { OrdersService } from './orders.service.js';
import { CurrencyConversionService } from './services/currency-conversion.service.js';
import { CouponsService } from './services/coupons.service.js';
import { InventoryService } from './services/inventory.service.js';
import { PricingService } from './services/pricing.service.js';
import { TransactionRunner } from './services/transaction-runner.service.js';

describe('OrdersService', () => {
  let service: OrdersService;
  const customers = {
    lookupForOrder: vi.fn(),
  };
  const prismaService = {
    product: {
      findMany: vi.fn(),
    },
  };
  const currencyConversion = {
    resolveUnitPrice: vi.fn(),
  };
  const coupons = {
    validate: vi.fn(),
  };
  const inventory = {
    reserve: vi.fn(),
  };
  const config = {
    get: vi.fn().mockReturnValue('10'),
  };
  const transactions = {
    run: vi.fn(),
  };

  const customer = {
    id: 'customer-id',
    name: 'John Smith',
    email: 'john@example.com',
    deliveryCountry: 'GB' as const,
    orderCurrency: 'GBP' as const,
  };
  const product = {
    id: '00000000-0000-4000-8000-000000000101',
    name: 'Office Chair',
    category: 'FURNITURE' as const,
    inStock: 10,
    reservedStock: 2,
    allowSellingWhenOutOfStock: false,
    gbpMinor: 12000,
    eurMinor: 14000,
  };
  const directPrice = {
    currency: 'GBP' as const,
    originalCurrency: 'GBP' as const,
    originalUnitPriceMinor: 12000n,
    unitPriceMinor: 12000n,
    priceSource: 'direct' as const,
    exchangeRateId: null,
    exchangeRate: null,
    exchangeRateEffectiveAt: null,
  };

  function request(
    items: Array<{ productId: string; quantity: number }>,
    couponCode?: string,
  ): OrderQuoteDto {
    return {
      email: customer.email,
      items,
      ...(couponCode === undefined ? {} : { couponCode }),
    };
  }

  beforeEach(async () => {
    vi.clearAllMocks();
    customers.lookupForOrder.mockResolvedValue(customer);
    prismaService.product.findMany.mockImplementation(
      async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.includes(product.id) ? [product] : [],
    );
    currencyConversion.resolveUnitPrice.mockResolvedValue(directPrice);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrdersService,
        PricingService,
        { provide: CustomersService, useValue: customers },
        { provide: PrismaService, useValue: prismaService },
        {
          provide: CurrencyConversionService,
          useValue: currencyConversion,
        },
        { provide: CouponsService, useValue: coupons },
        { provide: InventoryService, useValue: inventory },
        { provide: ConfigService, useValue: config },
        { provide: TransactionRunner, useValue: transactions },
      ],
    }).compile();

    service = module.get<OrdersService>(OrdersService);
  });

  it('creates a quote without writes and returns a detailed line and totals', async () => {
    const result = await service.quote(
      request([{ productId: product.id, quantity: 2 }]),
    );

    expect(result.totals).toEqual({
      subtotalMinor: '24000',
      discountMinor: '0',
      vatMinor: '4800',
      totalMinor: '28800',
    });
    expect(result.items[0]).toMatchObject({
      productId: product.id,
      productName: 'Office Chair',
      originalCurrency: 'GBP',
      originalUnitPriceMinor: '12000',
      unitPriceMinor: '12000',
      priceSource: 'direct',
    });
    expect(Object.keys(prismaService.product)).toEqual(['findMany']);
    expect(prismaService.product.findMany).toHaveBeenCalledOnce();
    expect(customers.lookupForOrder).toHaveBeenCalledOnce();
  });

  it('merges duplicate product entries before pricing', async () => {
    const result = await service.quote(
      request([
        { productId: product.id, quantity: 1 },
        { productId: product.id, quantity: 2 },
      ]),
    );

    expect(result.items).toHaveLength(1);
    expect(result.items[0].quantity).toBe(3);
    expect(currencyConversion.resolveUnitPrice).toHaveBeenCalledOnce();
  });

  it('rejects invalid quantities, including duplicate quantity overflow', async () => {
    await expect(
      service.quote(request([{ productId: product.id, quantity: 101 }])),
    ).rejects.toMatchObject({ response: { code: 'invalid_request' } });

    await expect(
      service.quote(
        request([
          { productId: product.id, quantity: 60 },
          { productId: product.id, quantity: 41 },
        ]),
      ),
    ).rejects.toMatchObject({ response: { code: 'invalid_request' } });
  });

  it('returns customer-not-found errors without looking up products', async () => {
    customers.lookupForOrder.mockRejectedValue(
      new BusinessException(
        'customer_not_found',
        404,
        'Customer not found',
      ),
    );

    await expect(
      service.quote(request([{ productId: product.id, quantity: 1 }])),
    ).rejects.toMatchObject({
      status: 404,
      response: { code: 'customer_not_found' },
    });
    expect(prismaService.product.findMany).not.toHaveBeenCalled();
  });

  it('returns product-not-found for unknown IDs', async () => {
    prismaService.product.findMany.mockResolvedValue([]);

    await expect(
      service.quote(request([{ productId: product.id, quantity: 1 }])),
    ).rejects.toMatchObject({
      status: 404,
      response: { code: 'product_not_found' },
    });
  });

  it('rejects quantities exceeding available inventory', async () => {
    await expect(
      service.quote(request([{ productId: product.id, quantity: 9 }])),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'insufficient_stock' },
    });
  });

  it('rejects backorder-eligible products when no stock is available', async () => {
    prismaService.product.findMany.mockResolvedValue([
      {
        ...product,
        inStock: 0,
        reservedStock: 0,
        allowSellingWhenOutOfStock: true,
      },
    ]);

    await expect(
      service.quote(request([{ productId: product.id, quantity: 1 }])),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'product_unavailable' },
    });
  });

  it('rejects ineligible coupons', async () => {
    coupons.validate.mockRejectedValue(
      new BusinessException('coupon_invalid', 400, 'Coupon is invalid'),
    );

    await expect(
      service.quote(
        request([{ productId: product.id, quantity: 1 }], 'INVALID'),
      ),
    ).rejects.toMatchObject({
      status: 400,
      response: { code: 'coupon_invalid' },
    });
  });
});
