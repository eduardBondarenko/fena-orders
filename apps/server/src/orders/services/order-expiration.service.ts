import { HttpStatus, Injectable } from '@nestjs/common';
import type { Prisma as PrismaTypes } from '../../generated/prisma/client.js';
import {
  OrderStatus,
  PaymentStatus,
} from '../../generated/prisma/enums.js';

import { BusinessException } from '../../common/business-exception.js';

type OrderTransaction = PrismaTypes.TransactionClient;
type LockedOrder = PrismaTypes.OrderGetPayload<{
  include: { items: { orderBy: { productId: 'asc' } } };
}>;

export interface LockedOrderState {
  order: LockedOrder;
  databaseTime: Date;
}

@Injectable()
export class OrderExpirationService {
  async lockOrder(
    transaction: OrderTransaction,
    orderId: string,
  ): Promise<boolean> {
    const rows = await transaction.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE
    `;
    return rows.length > 0;
  }

  async loadOrder(
    transaction: OrderTransaction,
    orderId: string,
  ): Promise<LockedOrder | null> {
    return transaction.order.findUnique({
      where: { id: orderId },
      include: { items: { orderBy: { productId: 'asc' } } },
    });
  }

  async lockResourcesAndRefresh(
    transaction: OrderTransaction,
    order: LockedOrder,
  ): Promise<LockedOrderState> {
    await transaction.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM customers WHERE id = ${order.customerId}::uuid FOR UPDATE
    `;

    for (const item of order.items) {
      await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM products WHERE id = ${item.productId}::uuid FOR UPDATE
      `;
    }

    if (order.couponId !== null) {
      await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM discount_coupons WHERE id = ${order.couponId}::uuid FOR UPDATE
      `;
    }

    const timeRows = await transaction.$queryRaw<
      Array<{ databaseTime: Date }>
    >`SELECT clock_timestamp() AS "databaseTime"`;
    const databaseTime = timeRows[0]?.databaseTime;
    if (!databaseTime) {
      throw new Error('Database did not return the current timestamp');
    }

    const refreshed = await this.loadOrder(transaction, order.id);
    if (!refreshed) {
      throw new Error('Locked order disappeared during its transaction');
    }
    return { order: refreshed, databaseTime };
  }

  async expireIfOverdue(
    transaction: OrderTransaction,
    state: LockedOrderState,
  ): Promise<boolean> {
    const { order, databaseTime } = state;
    if (
      order.status !== OrderStatus.PENDING ||
      order.paymentStatus !== PaymentStatus.PENDING ||
      databaseTime < order.expiresAt
    ) {
      return false;
    }

    const products = [];
    for (const item of order.items) {
      const product = await transaction.product.findUnique({
        where: { id: item.productId },
        select: { id: true, inStock: true, reservedStock: true },
      });
      if (!product || product.reservedStock < item.quantity) {
        throw new Error('Order inventory reservation is inconsistent');
      }
      products.push({ product, quantity: item.quantity });
    }

    let coupon: { id: string; reservedCount: number } | null = null;
    if (order.couponId !== null) {
      coupon = await transaction.discountCoupon.findUnique({
        where: { id: order.couponId },
        select: { id: true, reservedCount: true },
      });
      if (!coupon || coupon.reservedCount < 1) {
        throw new Error('Order coupon reservation is inconsistent');
      }
    }

    for (const { product, quantity } of products) {
      await transaction.product.update({
        where: { id: product.id },
        data: { reservedStock: { decrement: quantity } },
      });
    }

    if (coupon) {
      await transaction.discountCoupon.update({
        where: { id: coupon.id },
        data: { reservedCount: { decrement: 1 } },
      });
    }

    await transaction.customer.update({
      where: { id: order.customerId },
      data: { abandonedOrdersCount: { increment: 1 } },
    });
    await transaction.order.update({
      where: { id: order.id },
      data: {
        status: OrderStatus.CANCELLED,
        paymentStatus: PaymentStatus.EXPIRED,
        expiredAt: databaseTime,
        updatedAt: databaseTime,
      },
    });
    return true;
  }

  expiredConflict(): BusinessException {
    return new BusinessException(
      'order_expired',
      HttpStatus.CONFLICT,
      'Order payment deadline has passed',
    );
  }
}
