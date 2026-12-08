import { HttpStatus, Injectable } from '@nestjs/common';
import type {
  Country,
  Currency,
  OrderQuoteItemResponse,
  OrderTotals,
  ProductCategory as PublicProductCategory,
} from '@fena/contracts';
import type { ProductCategory } from '../../generated/prisma/enums.js';

import { BusinessException } from '../../common/business-exception.js';
import {
  assertPostgresBigint,
  roundHalfUp,
} from './money.js';
import type { ResolvedUnitPrice } from './currency-conversion.service.js';
import type { ValidatedCoupon } from './coupons.service.js';

export interface PricedCartItem {
  productId: string;
  productName: string;
  category: ProductCategory | null;
  quantity: number;
  price: ResolvedUnitPrice;
}

export interface PricingResult {
  items: OrderQuoteItemResponse[];
  totals: OrderTotals;
}

function mapCategory(
  category: ProductCategory | null,
): PublicProductCategory | null {
  switch (category) {
    case 'FURNITURE':
      return 'furniture';
    case 'ELECTRONICS':
      return 'electronics';
    case null:
      return null;
    default:
      throw new Error('Unsupported product category');
  }
}

function toAmountString(amount: bigint): string {
  return assertPostgresBigint(amount).toString();
}

@Injectable()
export class PricingService {
  calculate(
    country: Country,
    currency: Currency,
    items: readonly PricedCartItem[],
    coupon: ValidatedCoupon | null,
  ): PricingResult {
    const vatRate = country === 'GB' ? 20 : 23;
    let orderSubtotal = 0n;
    let orderDiscount = 0n;
    let orderVat = 0n;
    let orderTotal = 0n;

    const calculatedItems = items.map((item): OrderQuoteItemResponse => {
      if (!Number.isSafeInteger(item.quantity) || item.quantity <= 0) {
        throw new BusinessException(
          'invalid_request',
          HttpStatus.BAD_REQUEST,
          'Quantity must be a positive integer',
        );
      }

      const subtotalMinor = assertPostgresBigint(
        item.price.unitPriceMinor * BigInt(item.quantity),
      );
      const discountPercentage =
        coupon &&
        (coupon.category === null || coupon.category === item.category)
          ? coupon.discountPercentage
          : 0;
      const discountMinor = assertPostgresBigint(
        roundHalfUp(
          subtotalMinor * BigInt(discountPercentage),
          100n,
        ),
      );
      const netMinor = subtotalMinor - discountMinor;
      const vatMinor = assertPostgresBigint(
        roundHalfUp(netMinor * BigInt(vatRate), 100n),
      );
      const totalMinor = assertPostgresBigint(netMinor + vatMinor);

      orderSubtotal = assertPostgresBigint(orderSubtotal + subtotalMinor);
      orderDiscount = assertPostgresBigint(orderDiscount + discountMinor);
      orderVat = assertPostgresBigint(orderVat + vatMinor);
      orderTotal = assertPostgresBigint(orderTotal + totalMinor);

      return {
        productId: item.productId,
        productName: item.productName,
        category: mapCategory(item.category),
        quantity: item.quantity,
        currency,
        originalCurrency: item.price.originalCurrency,
        originalUnitPriceMinor: toAmountString(
          item.price.originalUnitPriceMinor,
        ),
        priceSource: item.price.priceSource,
        exchangeRateId: item.price.exchangeRateId,
        exchangeRate: item.price.exchangeRate,
        exchangeRateEffectiveAt:
          item.price.exchangeRateEffectiveAt?.toISOString() ?? null,
        unitPriceMinor: toAmountString(item.price.unitPriceMinor),
        subtotalMinor: toAmountString(subtotalMinor),
        discountPercentage,
        discountMinor: toAmountString(discountMinor),
        vatRate,
        vatMinor: toAmountString(vatMinor),
        totalMinor: toAmountString(totalMinor),
      };
    });

    return {
      items: calculatedItems,
      totals: {
        subtotalMinor: toAmountString(orderSubtotal),
        discountMinor: toAmountString(orderDiscount),
        vatMinor: toAmountString(orderVat),
        totalMinor: toAmountString(orderTotal),
      },
    };
  }
}
