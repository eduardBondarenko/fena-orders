import { createHash } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { HttpStatus, Injectable } from '@nestjs/common';
import type {
  OrderResponse,
  OrderQuoteItemRequest,
  OrderQuoteResponse,
  OrderSummaryResponse,
  OrderListResponse,
} from '@fena/contracts';
import {
  Prisma,
  type Product as PrismaProduct,
  type PaymentAttempt,
  type Refund,
} from '../generated/prisma/client.js';
import type { Prisma as PrismaTypes } from '../generated/prisma/client.js';
import {
  OrderStatus,
  PaymentStatus,
} from '../generated/prisma/enums.js';
import type { ValidatedCoupon } from './services/coupons.service.js';
import type { CreateOrderDto, OrderListQueryDto } from './dto/order-quote.dto.js';

import { BusinessException } from '../common/business-exception.js';
import { CustomersService } from '../customers/customers.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { Currency } from '../generated/prisma/enums.js';
import { CurrencyConversionService } from './services/currency-conversion.service.js';
import { CouponsService } from './services/coupons.service.js';
import { InventoryService } from './services/inventory.service.js';
import { PricingService } from './services/pricing.service.js';
import { TransactionRunner } from './services/transaction-runner.service.js';
import {
  MAX_QUOTE_ITEM_COUNT,
  MAX_QUANTITY_PER_PRODUCT,
  type OrderQuoteDto,
} from './dto/order-quote.dto.js';

type QuoteProduct = Pick<
  PrismaProduct,
  | 'id'
  | 'name'
  | 'category'
  | 'inStock'
  | 'reservedStock'
  | 'allowSellingWhenOutOfStock'
  | 'gbpMinor'
  | 'eurMinor'
>;

type OrderTransaction = PrismaTypes.TransactionClient;
type PersistedOrder = PrismaTypes.OrderGetPayload<{
  include: { items: true };
}>;

const quoteProductSelection = {
  id: true,
  name: true,
  category: true,
  inStock: true,
  reservedStock: true,
  allowSellingWhenOutOfStock: true,
  gbpMinor: true,
  eurMinor: true,
} as const;

function mergeItems(
  items: readonly OrderQuoteItemRequest[],
): OrderQuoteItemRequest[] {
  if (items.length === 0 || items.length > MAX_QUOTE_ITEM_COUNT) {
    throw new BusinessException(
      'invalid_request',
      HttpStatus.BAD_REQUEST,
      'Cart must contain between 1 and 50 item entries',
    );
  }

  const quantities = new Map<string, number>();
  for (const item of items) {
    const productId = item.productId.toLowerCase();
    const quantity = (quantities.get(productId) ?? 0) + item.quantity;
    if (
      !Number.isSafeInteger(item.quantity) ||
      item.quantity <= 0 ||
      quantity > MAX_QUANTITY_PER_PRODUCT
    ) {
      throw new BusinessException(
        'invalid_request',
        HttpStatus.BAD_REQUEST,
        'Quantity per product cannot exceed 100',
      );
    }
    quantities.set(productId, quantity);
  }

  return [...quantities]
    .map(([productId, quantity]) => ({ productId, quantity }))
    .sort((left, right) => left.productId.localeCompare(right.productId));
}

function availableStock(product: QuoteProduct): number {
  return product.inStock - product.reservedStock;
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly customers: CustomersService,
    private readonly prisma: PrismaService,
    private readonly currencyConversion: CurrencyConversionService,
    private readonly coupons: CouponsService,
    private readonly pricing: PricingService,
    private readonly inventory: InventoryService,
    private readonly config: ConfigService,
    private readonly transactions: TransactionRunner,
  ) {}

  async quote(request: OrderQuoteDto): Promise<OrderQuoteResponse> {
    const calculatedAt = new Date();
    const items = mergeItems(request.items);
    const customer = await this.customers.lookupForOrder(request.email);
    const products = await this.prisma.product.findMany({
      where: { id: { in: items.map((item) => item.productId) } },
      select: quoteProductSelection,
    });
    const productsById = new Map(products.map((product) => [product.id, product]));

    const productItems: { product: QuoteProduct; quantity: number }[] = [];
    for (const item of items) {
      const product = productsById.get(item.productId);
      if (!product) {
        throw new BusinessException(
          'product_not_found',
          HttpStatus.NOT_FOUND,
          'Product not found',
        );
      }
      const stock = availableStock(product);
      if (stock <= 0) {
        throw new BusinessException(
          'product_unavailable',
          HttpStatus.CONFLICT,
          'Product is unavailable for regular orders',
        );
      }
      if (item.quantity > stock) {
        throw new BusinessException(
          'insufficient_stock',
          HttpStatus.CONFLICT,
          'Requested quantity exceeds available stock',
        );
      }
      productItems.push({ product, quantity: item.quantity });
    }

    let coupon: ValidatedCoupon | null = null;
    if (request.couponCode !== undefined) {
      coupon = await this.coupons.validate(
        customer.id,
        request.couponCode,
        productItems.map(({ product }) => ({ category: product.category })),
        calculatedAt,
      );
    }

    const pricedItems = await Promise.all(
      productItems.map(async ({ product, quantity }) => ({
        productId: product.id,
        productName: product.name,
        category: product.category,
        quantity,
        price: await this.currencyConversion.resolveUnitPrice(
          product,
          customer.orderCurrency,
          calculatedAt,
        ),
      })),
    );
    const priced = this.pricing.calculate(
      customer.deliveryCountry,
      customer.orderCurrency,
      pricedItems,
      coupon,
    );

    return {
      deliveryCountry: customer.deliveryCountry,
      currency: customer.orderCurrency,
      couponCode: coupon?.code ?? null,
      calculatedAt: calculatedAt.toISOString(),
      items: priced.items,
      totals: priced.totals,
    };
  }

  async create(
    request: CreateOrderDto,
    requestedIdempotencyKey: string | undefined,
  ): Promise<{ order: OrderResponse; replayed: boolean }> {
    const email = request.email.trim().toLowerCase();
    const items = mergeItems(request.items);
    const couponCode =
      request.couponCode === undefined
        ? null
        : request.couponCode.trim().toUpperCase();
    const idempotencyKey = this.validateIdempotencyKey(
      requestedIdempotencyKey,
    );
    const requestHash = createHash('sha256')
      .update(
        JSON.stringify({
          email,
          items,
          couponCode,
        }),
      )
      .digest('hex');
    const expirationMinutes = this.getExpirationMinutes();

    return this.transactions.run((transaction) =>
      this.createInTransaction(
        transaction,
        email,
        items,
        couponCode,
        idempotencyKey,
        requestHash,
        expirationMinutes,
      ),
    );
  }

  async findAll(query: OrderListQueryDto): Promise<OrderListResponse> {
    const page = query.page;
    const limit = query.limit;
    const where = query.email ? { customerEmail: query.email } : undefined;
    const [orders, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          customerName: true,
          currency: true,
          subtotalMinor: true,
          discountMinor: true,
          vatMinor: true,
          totalMinor: true,
          status: true,
          paymentStatus: true,
          createdAt: true,
          expiresAt: true,
        },
      }),
      this.prisma.order.count({ where }),
    ]);

    return {
      items: orders.map((order) => this.toSummary(order)),
      page,
      limit,
      total,
    };
  }

  async findById(id: string): Promise<OrderResponse> {
    const order = await this.prisma.order.findUnique({
      where: { id },
      include: {
        items: { orderBy: [{ productId: 'asc' }, { id: 'asc' }] },
        paymentAttempts: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
        refund: true,
      },
    });
    if (!order) {
      throw new BusinessException(
        'order_not_found',
        HttpStatus.NOT_FOUND,
        'Order not found',
      );
    }
    return this.toOrderResponse(order, order.paymentAttempts, order.refund);
  }

  private async createInTransaction(
    transaction: OrderTransaction,
    email: string,
    items: OrderQuoteItemRequest[],
    couponCode: string | null,
    idempotencyKey: string,
    requestHash: string,
    expirationMinutes: number,
  ): Promise<{ order: OrderResponse; replayed: boolean }> {
    const customerRows = await transaction.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM customers WHERE email = ${email} FOR UPDATE
    `;
    const customerId = customerRows[0]?.id;
    if (!customerId) {
      throw new BusinessException(
        'customer_not_found',
        HttpStatus.NOT_FOUND,
        'Customer not found',
      );
    }

    const existing = await transaction.order.findUnique({
      where: {
        customerId_idempotencyKey: { customerId, idempotencyKey },
      },
      include: {
        items: { orderBy: [{ productId: 'asc' }, { id: 'asc' }] },
        paymentAttempts: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
        refund: true,
      },
    });
    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw new BusinessException(
          'idempotency_conflict',
          HttpStatus.CONFLICT,
          'Idempotency key was already used with a different request',
        );
      }
      return {
        order: this.toOrderResponse(
          existing,
          existing.paymentAttempts,
          existing.refund,
        ),
        replayed: true,
      };
    }

    for (const { productId } of items) {
      await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM products WHERE id = ${productId}::uuid FOR UPDATE
      `;
    }

    const products = await transaction.product.findMany({
      where: { id: { in: items.map((item) => item.productId) } },
      select: quoteProductSelection,
    });
    const productsById = new Map(products.map((product) => [product.id, product]));
    const productItems: { product: QuoteProduct; quantity: number }[] = [];

    for (const item of items) {
      const product = productsById.get(item.productId);
      if (!product) {
        throw new BusinessException(
          'product_not_found',
          HttpStatus.NOT_FOUND,
          'Product not found',
        );
      }
      productItems.push({ product, quantity: item.quantity });
    }

    if (couponCode !== null) {
      await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM discount_coupons
        WHERE customer_id = ${customerId}::uuid AND code = ${couponCode}
        FOR UPDATE
      `;
    }

    const timestampRows = await transaction.$queryRaw<
      Array<{ calculatedAt: Date }>
    >`SELECT clock_timestamp() AS "calculatedAt"`;
    const calculatedAt = timestampRows[0]?.calculatedAt;
    if (!calculatedAt) {
      throw new Error('Database did not return a calculation timestamp');
    }

    const customer = await transaction.customer.findUnique({
      where: { id: customerId },
      select: {
        id: true,
        name: true,
        email: true,
        deliveryCountry: true,
        orderCurrency: true,
      },
    });
    if (!customer) {
      throw new BusinessException(
        'customer_not_found',
        HttpStatus.NOT_FOUND,
        'Customer not found',
      );
    }

    for (const { product, quantity } of productItems) {
      const available = availableStock(product);
      if (available <= 0) {
        throw new BusinessException(
          'product_unavailable',
          HttpStatus.CONFLICT,
          'Product is unavailable for regular orders',
        );
      }
      if (quantity > available) {
        throw new BusinessException(
          'insufficient_stock',
          HttpStatus.CONFLICT,
          'Requested quantity exceeds available stock',
        );
      }
    }

    let coupon: ValidatedCoupon | null = null;
    if (couponCode !== null) {
      coupon = await this.coupons.validate(
        customer.id,
        couponCode,
        productItems.map(({ product }) => ({ category: product.category })),
        calculatedAt,
        transaction,
      );
    }

    const pricedItems = [];
    for (const { product, quantity } of productItems) {
      pricedItems.push({
        productId: product.id,
        productName: product.name,
        category: product.category,
        quantity,
        price: await this.currencyConversion.resolveUnitPrice(
          product,
          customer.orderCurrency,
          calculatedAt,
          transaction,
        ),
      });
    }

    const priced = this.pricing.calculate(
      customer.deliveryCountry,
      customer.orderCurrency,
      pricedItems,
      coupon,
    );

    for (const { product, quantity } of productItems) {
      await this.inventory.reserve(transaction, product, quantity);
    }

    if (coupon) {
      await transaction.discountCoupon.update({
        where: { id: coupon.id },
        data: { reservedCount: { increment: 1 } },
      });
    }

    const expiresAt = new Date(
      calculatedAt.getTime() + expirationMinutes * 60_000,
    );
    const order = await transaction.order.create({
      data: {
        customerId: customer.id,
        customerName: customer.name,
        customerEmail: customer.email,
        deliveryCountry: customer.deliveryCountry,
        currency: customer.orderCurrency,
        couponId: coupon?.id ?? null,
        couponCode: coupon?.code ?? null,
        subtotalMinor: BigInt(priced.totals.subtotalMinor),
        discountMinor: BigInt(priced.totals.discountMinor),
        vatMinor: BigInt(priced.totals.vatMinor),
        totalMinor: BigInt(priced.totals.totalMinor),
        idempotencyKey,
        requestHash,
        status: OrderStatus.PENDING,
        paymentStatus: PaymentStatus.PENDING,
        createdAt: calculatedAt,
        updatedAt: calculatedAt,
        expiresAt,
        items: {
          create: priced.items.map((item) => ({
            product: { connect: { id: item.productId } },
            productName: item.productName,
            category: productsById.get(item.productId)?.category ?? null,
            quantity: item.quantity,
            originalCurrency: item.originalCurrency,
            originalUnitPriceMinor: Number(item.originalUnitPriceMinor),
            priceSource:
              item.priceSource === 'direct' ? 'DIRECT' : 'CONVERTED',
            exchangeRate:
              item.exchangeRate === null
                ? null
                : new Prisma.Decimal(item.exchangeRate),
            rateRecord:
              item.exchangeRateId === null
                ? undefined
                : { connect: { id: item.exchangeRateId } },
            exchangeRateEffectiveAt:
              item.exchangeRateEffectiveAt === null
                ? null
                : new Date(item.exchangeRateEffectiveAt),
            unitPriceMinor: BigInt(item.unitPriceMinor),
            subtotalMinor: BigInt(item.subtotalMinor),
            discountPercentage: item.discountPercentage,
            discountMinor: BigInt(item.discountMinor),
            vatRate: item.vatRate,
            vatMinor: BigInt(item.vatMinor),
            totalMinor: BigInt(item.totalMinor),
          })),
        },
      },
      include: {
        items: { orderBy: [{ productId: 'asc' }, { id: 'asc' }] },
      },
    });

    return { order: this.toOrderResponse(order), replayed: false };
  }

  private validateIdempotencyKey(value: string | undefined): string {
    const key = value?.trim();
    if (!key || key.length > 255) {
      throw new BusinessException(
        'invalid_request',
        HttpStatus.BAD_REQUEST,
        'A valid Idempotency-Key header is required',
      );
    }
    return key;
  }

  private getExpirationMinutes(): number {
    const configured = this.config.get<string>('ORDER_EXPIRATION_MINUTES');
    const value = configured === undefined ? 10 : Number(configured);
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Error('ORDER_EXPIRATION_MINUTES must be a positive integer');
    }
    return value;
  }

  toOrderResponse(
    order: PersistedOrder,
    paymentAttempts: readonly PaymentAttempt[] = [],
    refund: Refund | null = null,
  ): OrderResponse {
    return {
      id: order.id,
      customerName: order.customerName,
      customerEmail: order.customerEmail,
      deliveryCountry: order.deliveryCountry,
      currency: order.currency,
      couponCode: order.couponCode,
      status: order.status.toLowerCase() as OrderResponse['status'],
      paymentStatus: order.paymentStatus.toLowerCase() as OrderResponse['paymentStatus'],
      createdAt: order.createdAt.toISOString(),
      expiresAt: order.expiresAt.toISOString(),
      paidAt: order.paidAt?.toISOString() ?? null,
      expiredAt: order.expiredAt?.toISOString() ?? null,
      refundedAt: order.refundedAt?.toISOString() ?? null,
      refund:
        refund === null
          ? null
          : {
              id: refund.id,
              orderId: refund.orderId,
              paymentAttemptId: refund.paymentAttemptId,
              amountMinor: refund.amountMinor.toString(),
              currency: refund.currency,
              createdAt: refund.createdAt.toISOString(),
            },
      paymentAttempts: paymentAttempts.map((attempt) => ({
        id: attempt.id,
        status: attempt.status.toLowerCase() as 'success' | 'failed',
        amountMinor: attempt.amountMinor.toString(),
        currency: attempt.currency,
        failureReason: attempt.failureReason,
        createdAt: attempt.createdAt.toISOString(),
      })),
      items: order.items.map((item) => ({
        productId: item.productId,
        productName: item.productName,
        category:
          item.category === null
            ? null
            : (item.category.toLowerCase() as OrderResponse['items'][number]['category']),
        quantity: item.quantity,
        currency: order.currency,
        originalCurrency: item.originalCurrency,
        originalUnitPriceMinor: item.originalUnitPriceMinor.toString(),
        priceSource: item.priceSource.toLowerCase() as OrderResponse['items'][number]['priceSource'],
        exchangeRateId: item.exchangeRateId,
        exchangeRate: item.exchangeRate?.toString() ?? null,
        exchangeRateEffectiveAt:
          item.exchangeRateEffectiveAt?.toISOString() ?? null,
        unitPriceMinor: item.unitPriceMinor.toString(),
        subtotalMinor: item.subtotalMinor.toString(),
        discountPercentage: item.discountPercentage,
        discountMinor: item.discountMinor.toString(),
        vatRate: item.vatRate,
        vatMinor: item.vatMinor.toString(),
        totalMinor: item.totalMinor.toString(),
      })),
      totals: {
        subtotalMinor: order.subtotalMinor.toString(),
        discountMinor: order.discountMinor.toString(),
        vatMinor: order.vatMinor.toString(),
        totalMinor: order.totalMinor.toString(),
      },
    };
  }

  private toSummary(order: {
    id: string;
    customerName: string;
    currency: Currency;
    subtotalMinor: bigint;
    discountMinor: bigint;
    vatMinor: bigint;
    totalMinor: bigint;
    status: OrderStatus;
    paymentStatus: PaymentStatus;
    createdAt: Date;
    expiresAt: Date;
  }): OrderSummaryResponse {
    return {
      id: order.id,
      customerName: order.customerName,
      currency: order.currency,
      subtotalMinor: order.subtotalMinor.toString(),
      discountMinor: order.discountMinor.toString(),
      vatMinor: order.vatMinor.toString(),
      totalMinor: order.totalMinor.toString(),
      status: order.status.toLowerCase() as OrderSummaryResponse['status'],
      paymentStatus: order.paymentStatus.toLowerCase() as OrderSummaryResponse['paymentStatus'],
      createdAt: order.createdAt.toISOString(),
      expiresAt: order.expiresAt.toISOString(),
    };
  }
}
