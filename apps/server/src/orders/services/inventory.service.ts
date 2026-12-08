import { HttpStatus, Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';

import { BusinessException } from '../../common/business-exception.js';

export interface LockedInventory {
  id: string;
  inStock: number;
  reservedStock: number;
  allowSellingWhenOutOfStock: boolean;
}

@Injectable()
export class InventoryService {
  async reserve(
    transaction: Prisma.TransactionClient,
    product: LockedInventory,
    quantity: number,
  ): Promise<void> {
    const availableStock = product.inStock - product.reservedStock;
    if (availableStock <= 0) {
      throw new BusinessException(
        'product_unavailable',
        HttpStatus.CONFLICT,
        'Product is unavailable for regular orders',
      );
    }
    if (!Number.isInteger(quantity) || quantity <= 0 || quantity > availableStock) {
      throw new BusinessException(
        'insufficient_stock',
        HttpStatus.CONFLICT,
        'Requested quantity exceeds available stock',
      );
    }

    await transaction.product.update({
      where: { id: product.id },
      data: { reservedStock: { increment: quantity } },
    });
  }

  async consumeReservation(
    transaction: Prisma.TransactionClient,
    product: Pick<LockedInventory, 'id' | 'inStock' | 'reservedStock'>,
    quantity: number,
  ): Promise<void> {
    if (
      !Number.isInteger(quantity) ||
      quantity <= 0 ||
      product.inStock < quantity ||
      product.reservedStock < quantity
    ) {
      throw new Error('Order inventory reservation is inconsistent');
    }

    await transaction.product.update({
      where: { id: product.id },
      data: {
        inStock: { decrement: quantity },
        reservedStock: { decrement: quantity },
      },
    });
  }

  async restoreRefundInventory(
    transaction: Prisma.TransactionClient,
    product: Pick<LockedInventory, 'id' | 'inStock'>,
    quantity: number,
  ): Promise<void> {
    if (
      !Number.isInteger(quantity) ||
      quantity <= 0 ||
      product.inStock + quantity > 2_147_483_647
    ) {
      throw new BusinessException(
        'inventory_limit_exceeded',
        HttpStatus.CONFLICT,
        'Refund inventory restoration exceeds product capacity',
      );
    }

    await transaction.product.update({
      where: { id: product.id },
      data: { inStock: { increment: quantity } },
    });
  }
}
