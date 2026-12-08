import { HttpStatus, Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import type { ProductCategory } from '../../generated/prisma/enums.js';

import { BusinessException } from '../../common/business-exception.js';
import { PrismaService } from '../../prisma/prisma.service.js';

type CouponReader = Pick<Prisma.TransactionClient, 'discountCoupon'>;

export interface CouponCartProduct {
  category: ProductCategory | null;
}

export interface ValidatedCoupon {
  id: string;
  code: string;
  discountPercentage: number;
  category: ProductCategory | null;
}

@Injectable()
export class CouponsService {
  constructor(private readonly prisma: PrismaService) {}

  async validate(
    customerId: string,
    requestedCode: string,
    products: readonly CouponCartProduct[],
    calculatedAt: Date,
    client: CouponReader = this.prisma,
  ): Promise<ValidatedCoupon> {
    const code = requestedCode.trim().toUpperCase();
    const coupon = await client.discountCoupon.findUnique({
      where: {
        customerId_code: {
          customerId,
          code,
        },
      },
      select: {
        id: true,
        code: true,
        expired: true,
        expiresAt: true,
        discountPercentage: true,
        category: true,
        maxUses: true,
        usedCount: true,
        reservedCount: true,
      },
    });

    if (
      !coupon ||
      coupon.expired ||
      (coupon.expiresAt !== null && coupon.expiresAt <= calculatedAt) ||
      coupon.usedCount + coupon.reservedCount >= coupon.maxUses ||
      !Number.isInteger(coupon.discountPercentage) ||
      coupon.discountPercentage < 1 ||
      coupon.discountPercentage > 100
    ) {
      throw this.invalidCoupon();
    }

    if (
      coupon.category !== null &&
      !products.some((product) => product.category === coupon.category)
    ) {
      throw this.invalidCoupon();
    }

    return {
      id: coupon.id,
      code: coupon.code.trim().toUpperCase(),
      discountPercentage: coupon.discountPercentage,
      category: coupon.category,
    };
  }

  private invalidCoupon(): BusinessException {
    return new BusinessException(
      'coupon_invalid',
      HttpStatus.BAD_REQUEST,
      'Coupon is invalid or not eligible for this order',
    );
  }
}
