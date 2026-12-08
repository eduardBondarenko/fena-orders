import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  OrderResponse,
  PaymentOutcome,
  PaymentResponse,
} from '@fena/contracts';
import type { Prisma as PrismaTypes } from '../generated/prisma/client.js';
import type { PaymentAttempt } from '../generated/prisma/client.js';
import {
  OrderStatus,
  OutboxEventType,
  OutboxStatus,
  PaymentAttemptStatus,
  PaymentStatus,
} from '../generated/prisma/enums.js';

import { BusinessException } from '../common/business-exception.js';
import { InventoryService } from './services/inventory.service.js';
import { OrderExpirationService } from './services/order-expiration.service.js';
import { TransactionRunner } from './services/transaction-runner.service.js';
import type { CreatePaymentDto } from './dto/create-payment.dto.js';
import { OrdersService } from './orders.service.js';

type OrderTransaction = PrismaTypes.TransactionClient;

@Injectable()
export class PaymentsService {
  constructor(
    private readonly config: ConfigService,
    private readonly transactions: TransactionRunner,
    private readonly expiration: OrderExpirationService,
    private readonly inventory: InventoryService,
    private readonly orders: OrdersService,
  ) {}

  async create(
    orderId: string,
    idempotencyKey: string | undefined,
    request: CreatePaymentDto,
  ): Promise<{ response: PaymentResponse; replayed: boolean }> {
    const key = this.validateIdempotencyKey(idempotencyKey);
    const result = await this.transactions.run((transaction) =>
      this.createInTransaction(transaction, orderId, key, request.outcome),
    );
    if (result.expired) throw this.expiration.expiredConflict();
    if (result.response === null) {
      throw new Error('Payment transaction returned no response');
    }
    return { response: result.response, replayed: result.replayed };
  }

  private async createInTransaction(
    transaction: OrderTransaction,
    orderId: string,
    idempotencyKey: string,
    outcome: PaymentOutcome,
  ): Promise<{
    response: PaymentResponse | null;
    replayed: boolean;
    expired: boolean;
  }> {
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

    const existing = await transaction.paymentAttempt.findUnique({
      where: { orderId_idempotencyKey: { orderId, idempotencyKey } },
    });
    if (existing) {
      const expectedStatus = outcome === 'success' ? 'success' : 'failed';
      if (existing.status.toLowerCase() !== expectedStatus) {
        throw new BusinessException(
          'idempotency_conflict',
          HttpStatus.CONFLICT,
          'Idempotency key was already used with a different outcome',
        );
      }
      const current = await this.expiration.loadOrder(transaction, orderId);
      if (!current) throw new Error('Locked order disappeared');
      return {
        response: await this.toPaymentResponse(transaction, existing, current),
        replayed: true,
        expired: false,
      };
    }

    const locked = await this.expiration.lockResourcesAndRefresh(
      transaction,
      order,
    );
    order = locked.order;

    if (
      order.status !== OrderStatus.PENDING ||
      order.paymentStatus !== PaymentStatus.PENDING
    ) {
      throw new BusinessException(
        'order_terminal',
        HttpStatus.CONFLICT,
        'Order no longer accepts payment attempts',
      );
    }

    if (locked.databaseTime >= order.expiresAt) {
      const expired = await this.expiration.expireIfOverdue(
        transaction,
        locked,
      );
      if (!expired) {
        throw new Error('Order was overdue but could not be expired');
      }
      return {
        response: null,
        replayed: false,
        expired,
      };
    }

    const attempt = await transaction.paymentAttempt.create({
      data: {
        orderId,
        status:
          outcome === 'success'
            ? PaymentAttemptStatus.SUCCESS
            : PaymentAttemptStatus.FAILED,
        amountMinor: order.totalMinor,
        currency: order.currency,
        idempotencyKey,
        failureReason: outcome === 'failure' ? 'simulated_failure' : null,
        createdAt: locked.databaseTime,
      },
    });

    if (outcome === 'success') {
      await this.completePayment(transaction, order, locked.databaseTime);
    }

    const current = await this.expiration.loadOrder(transaction, orderId);
    if (!current) throw new Error('Locked order disappeared');
    return {
      response: await this.toPaymentResponse(transaction, attempt, current),
      replayed: false,
      expired: false,
    };
  }

  private async completePayment(
    transaction: OrderTransaction,
    order: NonNullable<Awaited<ReturnType<OrderExpirationService['loadOrder']>>>,
    paidAt: Date,
  ): Promise<void> {
    const products: Array<{ id: string; inStock: number; reservedStock: number }> = [];
    for (const item of order.items) {
      const product = await transaction.product.findUnique({
        where: { id: item.productId },
        select: { id: true, inStock: true, reservedStock: true },
      });
      if (
        !product ||
        product.inStock < item.quantity ||
        product.reservedStock < item.quantity
      ) {
        throw new Error('Order inventory reservation is inconsistent');
      }
      products.push(product);
    }

    let coupon: { id: string; usedCount: number; reservedCount: number; maxUses: number } | null =
      null;
    if (order.couponId !== null) {
      coupon = await transaction.discountCoupon.findUnique({
        where: { id: order.couponId },
        select: {
          id: true,
          usedCount: true,
          reservedCount: true,
          maxUses: true,
        },
      });
      if (
        !coupon ||
        coupon.reservedCount < 1 ||
        coupon.usedCount + coupon.reservedCount > coupon.maxUses
      ) {
        throw new Error('Order coupon reservation is inconsistent');
      }
    }

    for (let index = 0; index < order.items.length; index += 1) {
      const item = order.items[index];
      await this.inventory.consumeReservation(
        transaction,
        products[index],
        item.quantity,
      );
    }

    if (coupon) {
      await transaction.discountCoupon.update({
        where: { id: coupon.id },
        data: {
          reservedCount: { decrement: 1 },
          usedCount: { increment: 1 },
        },
      });
    }

    await transaction.customer.update({
      where: { id: order.customerId },
      data: { completedOrdersCount: { increment: 1 } },
    });
    await transaction.order.update({
      where: { id: order.id },
      data: {
        status: OrderStatus.COMPLETED,
        paymentStatus: PaymentStatus.PAID,
        paidAt,
        updatedAt: paidAt,
      },
    });

    await transaction.outboxEvent.create({
      data: {
        eventType: OutboxEventType.ORDER_PAID,
        aggregateId: order.id,
        status: OutboxStatus.PENDING,
        maxAttempts: this.emailMaxAttempts(),
        payload: {
          orderId: order.id,
          customerName: order.customerName,
          customerEmail: order.customerEmail,
          currency: order.currency,
          items: order.items.map((item) => ({
            productName: item.productName,
            quantity: item.quantity,
            unitPriceMinor: item.unitPriceMinor.toString(),
            subtotalMinor: item.subtotalMinor.toString(),
            discountMinor: item.discountMinor.toString(),
            vatMinor: item.vatMinor.toString(),
            totalMinor: item.totalMinor.toString(),
          })),
          totals: {
            subtotalMinor: order.subtotalMinor.toString(),
            discountMinor: order.discountMinor.toString(),
            vatMinor: order.vatMinor.toString(),
            totalMinor: order.totalMinor.toString(),
          },
          paidAt: paidAt.toISOString(),
        },
      },
    });
  }

  private async toPaymentResponse(
    transaction: OrderTransaction,
    attempt: PaymentAttempt,
    order: NonNullable<Awaited<ReturnType<OrderExpirationService['loadOrder']>>>,
  ): Promise<PaymentResponse> {
    const attempts = await transaction.paymentAttempt.findMany({
      where: { orderId: order.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const refund = await transaction.refund.findUnique({
      where: { orderId: order.id },
    });
    const orderResponse: OrderResponse = this.orders.toOrderResponse(
      order,
      attempts,
      refund,
    );
    return {
      paymentAttempt: {
        id: attempt.id,
        status: attempt.status.toLowerCase() as 'success' | 'failed',
        amountMinor: attempt.amountMinor.toString(),
        currency: attempt.currency,
        failureReason: attempt.failureReason,
        createdAt: attempt.createdAt.toISOString(),
      },
      order: orderResponse,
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

  private emailMaxAttempts(): number {
    const configured = this.config.get<string>('EMAIL_MAX_ATTEMPTS');
    const attempts = configured === undefined ? 5 : Number(configured);
    if (
      !Number.isSafeInteger(attempts) ||
      attempts <= 0 ||
      attempts > 2_147_483_647
    ) {
      throw new Error(
        'EMAIL_MAX_ATTEMPTS must be a positive 32-bit integer',
      );
    }
    return attempts;
  }
}
