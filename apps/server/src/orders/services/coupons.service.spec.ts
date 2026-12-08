import { CouponsService } from './coupons.service.js';

describe('CouponsService', () => {
  const prismaService = {
    discountCoupon: {
      findUnique: vi.fn(),
    },
  };
  let service: CouponsService;
  const now = new Date('2026-12-08T12:00:00.000Z');
  const furniture = { category: 'FURNITURE' as const };
  const electronics = { category: 'ELECTRONICS' as const };
  const couponFixture = {
    id: 'coupon-id',
    code: 'WELCOME10',
    expired: false,
    expiresAt: null,
    discountPercentage: 10,
    category: null,
    maxUses: 2,
    usedCount: 0,
    reservedCount: 0,
  };

  beforeEach(() => {
    prismaService.discountCoupon.findUnique.mockReset();
    prismaService.discountCoupon.findUnique.mockResolvedValue(couponFixture);
    service = new CouponsService(prismaService as never);
  });

  it('accepts a customer-owned coupon and normalizes its code', async () => {
    await expect(
      service.validate('customer-id', ' welcome10 ', [furniture], now),
    ).resolves.toEqual({
      id: 'coupon-id',
      code: 'WELCOME10',
      discountPercentage: 10,
      category: null,
    });
    expect(prismaService.discountCoupon.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          customerId_code: { customerId: 'customer-id', code: 'WELCOME10' },
        },
      }),
    );
  });

  it('rejects a coupon not owned by the selected customer', async () => {
    prismaService.discountCoupon.findUnique.mockResolvedValue(null);
    await expect(
      service.validate('another-customer', 'WELCOME10', [furniture], now),
    ).rejects.toMatchObject({
      status: 400,
      response: { code: 'coupon_invalid' },
    });
  });

  it.each([
    ['expired flag', { expired: true }],
    ['expired timestamp', { expiresAt: now }],
    ['fully used', { usedCount: 2 }],
    ['fully reserved', { maxUses: 1, reservedCount: 1 }],
    ['invalid percentage', { discountPercentage: 101 }],
  ])('rejects coupons that are %s', async (_label, overrides) => {
    prismaService.discountCoupon.findUnique.mockResolvedValue({
      ...couponFixture,
      ...overrides,
    });
    await expect(
      service.validate('customer-id', 'WELCOME10', [furniture], now),
    ).rejects.toMatchObject({ response: { code: 'coupon_invalid' } });
  });

  it('accepts a matching category-specific coupon', async () => {
    prismaService.discountCoupon.findUnique.mockResolvedValue({
      ...couponFixture,
      category: 'FURNITURE',
      discountPercentage: 100,
    });
    await expect(
      service.validate(
        'customer-id',
        'welcome10',
        [electronics, furniture],
        now,
      ),
    ).resolves.toMatchObject({ category: 'FURNITURE', discountPercentage: 100 });
  });

  it('rejects a category-specific coupon with no matching products', async () => {
    prismaService.discountCoupon.findUnique.mockResolvedValue({
      ...couponFixture,
      category: 'FURNITURE',
    });
    await expect(
      service.validate('customer-id', 'WELCOME10', [electronics], now),
    ).rejects.toMatchObject({ response: { code: 'coupon_invalid' } });
  });
});
