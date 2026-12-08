import { HttpStatus, Injectable } from '@nestjs/common';
import type { RefundResultResponse } from '@fena/contracts';
import type {
  Prisma as PrismaTypes,
  Refund,
} from '../generated/prisma/client.js';
import {
  OrderStatus,
  PaymentAttemptStatus,
  PaymentStatus,
} from '../generated/prisma/enums.js';

import { BusinessException } from '../common/business-exception.js';
import { OrdersService } from './orders.service.js';
import { InventoryService } from './services/inventory.service.js';
import { TransactionRunner } from './services/transaction-runner.service.js';
import { OrderExpirationService } from './services/order-expiration.service.js';

type OrderTransaction = PrismaTypes.TransactionClient;
type RefundOrder = PrismaTypes.OrderGetPayload<{
  include: { items: { orderBy: { productId: 'asc' } } };
}>;

@Injectable()
export class RefundsService {
  constructor(
    private readonly transactions: TransactionRunner,
    private readonly expiration: OrderExpirationService,
    private readonly orders: OrdersService,
    private readonly inventory: InventoryService,
  ) {}

  async refund(
    orderId: string,
    requestedIdempotencyKey: string | undefined,
  ): Promise<{ response: RefundResultResponse; replayed: boolean }> {
    const idempotencyKey = this.validateIdempotencyKey(
      requestedIdempotencyKey,
    );
    return this.transactions.run((transaction) =>
      this.refundInTransaction(transaction, orderId, idempotencyKey),
    );
  }

  private async refundInTransaction(
    transaction: OrderTransaction,
    orderId: string,
    idempotencyKey: string,
  ): Promise<{ response: RefundResultResponse; replayed: boolean }> {
    if (!(await this.expiration.lockOrder(transaction, orderId))) {
      throw new BusinessException(
        'order_not_found',
        HttpStatus.NOT_FOUND,
        'Order not found',
      );
    }

    let order = await this.expiration.loadOrder(transaction, orderId);
    if (!order) {
      throw new BusinessException(
        'order_not_found',
        HttpStatus.NOT_FOUND,
        'Order not found',
      );
    }

    const existing = await transaction.refund.findUnique({
      where: { orderId },
    });
    if (existing) {
      if (existing.idempotencyKey !== idempotencyKey) {
        throw new BusinessException(
          'refund_already_exists',
          HttpStatus.CONFLICT,
          'Order already has a refund',
        );
      }
      const current = await this.loadResponseState(transaction, orderId);
      return {
        response: this.toResponse(existing, current.order, current.attempts),
        replayed: true,
      };
    }

    if (
      order.status !== OrderStatus.COMPLETED ||
      order.paymentStatus !== PaymentStatus.PAID
    ) {
      throw new BusinessException(
        'refund_not_allowed',
        HttpStatus.CONFLICT,
        'Only paid completed orders can be refunded',
      );
    }

    for (const item of order.items) {
      await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM products WHERE id = ${item.productId}::uuid FOR UPDATE
      `;
    }

    const timeRows = await transaction.$queryRaw<
      Array<{ databaseTime: Date }>
    >`SELECT clock_timestamp() AS "databaseTime"`;
    const refundedAt = timeRows[0]?.databaseTime;
    if (!refundedAt) {
      throw new Error('Database did not return the current timestamp');
    }

    const successfulAttempt = await transaction.paymentAttempt.findFirst({
      where: {
        orderId,
        status: PaymentAttemptStatus.SUCCESS,
      },
    });
    if (
      !successfulAttempt ||
      successfulAttempt.amountMinor !== order.totalMinor ||
      successfulAttempt.currency !== order.currency
    ) {
      throw new BusinessException(
        'refund_not_allowed',
        HttpStatus.CONFLICT,
        'A matching successful payment is required',
      );
    }

    const products = [];
    for (const item of order.items) {
      const product = await transaction.product.findUnique({
        where: { id: item.productId },
        select: { id: true, inStock: true, reservedStock: true },
      });
      if (!product) {
        throw new BusinessException(
          'refund_not_allowed',
          HttpStatus.CONFLICT,
          'Refund inventory record is missing',
        );
      }
      products.push({ product, quantity: item.quantity });
    }

    const refund = await transaction.refund.create({
      data: {
        orderId,
        paymentAttemptId: successfulAttempt.id,
        amountMinor: successfulAttempt.amountMinor,
        currency: successfulAttempt.currency,
        idempotencyKey,
        createdAt: refundedAt,
      },
    });

    for (const product of products) {
      await this.inventory.restoreRefundInventory(
        transaction,
        product.product,
        product.quantity,
      );
    }

    await transaction.order.update({
      where: { id: orderId },
      data: {
        status: OrderStatus.REFUNDED,
        paymentStatus: PaymentStatus.REFUNDED,
        refundedAt,
        updatedAt: refundedAt,
      },
    });

    const current = await this.loadResponseState(transaction, orderId);
    order = current.order;
    return {
      response: this.toResponse(refund, order, current.attempts),
      replayed: false,
    };
  }

  private async loadResponseState(
    transaction: OrderTransaction,
    orderId: string,
  ) {
    const order = await this.expiration.loadOrder(transaction, orderId);
    const attempts = await transaction.paymentAttempt.findMany({
      where: { orderId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const refund = await transaction.refund.findUnique({ where: { orderId } });
    if (!order || !refund) {
      throw new Error('Refund response state is incomplete');
    }
    return { order, attempts, refund };
  }

  private toResponse(
    refund: Refund,
    order: RefundOrder,
    attempts: Awaited<ReturnType<OrderTransaction['paymentAttempt']['findMany']>>,
  ): RefundResultResponse {
    return {
      refund: {
        id: refund.id,
        orderId: refund.orderId,
        paymentAttemptId: refund.paymentAttemptId,
        amountMinor: refund.amountMinor.toString(),
        currency: refund.currency,
        createdAt: refund.createdAt.toISOString(),
      },
      order: this.orders.toOrderResponse(order, attempts, refund),
    };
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
}
