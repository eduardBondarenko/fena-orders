import { PricingService } from './pricing.service.js';
import type { PricedCartItem } from './pricing.service.js';

describe('PricingService', () => {
  const service = new PricingService();

  function item(
    id: string,
    price: bigint,
    quantity = 1,
  ): PricedCartItem {
    return {
      productId: id,
      productName: `Product ${id}`,
      category: null,
      quantity,
      price: {
        currency: 'GBP',
        originalCurrency: 'GBP',
        originalUnitPriceMinor: price,
        unitPriceMinor: price,
        priceSource: 'direct',
        exchangeRateId: null,
        exchangeRate: null,
        exchangeRateEffectiveAt: null,
      },
    };
  }

  it('applies GB VAT to net after discount and supports 100% discount', () => {
    const result = service.calculate(
      'GB',
      'GBP',
      [item('a', 1000n)],
      {
        id: 'coupon',
        code: 'FREE',
        discountPercentage: 100,
        category: null,
      },
    );

    expect(result.items[0]).toMatchObject({
      discountMinor: '1000',
      vatRate: 20,
      vatMinor: '0',
      totalMinor: '0',
    });
    expect(result.totals).toEqual({
      subtotalMinor: '1000',
      discountMinor: '1000',
      vatMinor: '0',
      totalMinor: '0',
    });
  });

  it('applies IE VAT independently of order currency and after discount', () => {
    const result = service.calculate(
      'IE',
      'GBP',
      [item('a', 1000n)],
      {
        id: 'coupon',
        code: 'TEN',
        discountPercentage: 10,
        category: null,
      },
    );

    expect(result.items[0]).toMatchObject({
      currency: 'GBP',
      subtotalMinor: '1000',
      discountMinor: '100',
      vatRate: 23,
      vatMinor: '207',
      totalMinor: '1107',
    });
  });

  it('rounds each line discount and VAT HALF_UP and totals rounded line amounts', () => {
    const result = service.calculate(
      'GB',
      'EUR',
      [item('a', 5n), item('b', 5n)],
      {
        id: 'coupon',
        code: 'TEN',
        discountPercentage: 10,
        category: null,
      },
    );

    expect(result.items.map((line) => [line.discountMinor, line.vatMinor])).toEqual([
      ['1', '1'],
      ['1', '1'],
    ]);
    expect(result.totals).toEqual({
      subtotalMinor: '10',
      discountMinor: '2',
      vatMinor: '2',
      totalMinor: '10',
    });
  });

  it('sums amounts across multiple lines', () => {
    const result = service.calculate(
      'GB',
      'GBP',
      [item('a', 12000n, 2), item('b', 5000n)],
      null,
    );

    expect(result.totals).toEqual({
      subtotalMinor: '29000',
      discountMinor: '0',
      vatMinor: '5800',
      totalMinor: '34800',
    });
  });

  it('serializes every monetary amount as a base-10 string', () => {
    const result = service.calculate('GB', 'GBP', [item('a', 500n)], null);
    const serialized = JSON.parse(JSON.stringify(result)) as {
      items: Array<Record<string, unknown>>;
      totals: Record<string, unknown>;
    };

    expect(typeof serialized.items[0].subtotalMinor).toBe('string');
    expect(typeof serialized.totals.totalMinor).toBe('string');
  });

  it('rejects amounts exceeding PostgreSQL BIGINT limits', () => {
    let thrown: unknown;
    try {
      service.calculate(
        'GB',
        'GBP',
        [item('a', 9_223_372_036_854_775_807n, 2)],
        null,
      );
    } catch (error: unknown) {
      thrown = error;
    }

    expect(thrown).toMatchObject({
      response: { code: 'amount_out_of_range' },
    });
  });
});
