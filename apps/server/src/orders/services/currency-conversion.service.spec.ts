import { CurrencyConversionService } from './currency-conversion.service.js';

describe('CurrencyConversionService', () => {
  const exchangeRates = {
    findLatest: vi.fn(),
  };
  let service: CurrencyConversionService;
  const at = new Date('2026-12-08T12:00:00.000Z');

  beforeEach(() => {
    exchangeRates.findLatest.mockReset();
    service = new CurrencyConversionService(exchangeRates as never);
  });

  it('uses an explicit GBP price directly', async () => {
    await expect(
      service.resolveUnitPrice(
        { gbpMinor: 1200, eurMinor: 1400 },
        'GBP',
        at,
      ),
    ).resolves.toMatchObject({
      currency: 'GBP',
      originalCurrency: 'GBP',
      originalUnitPriceMinor: 1200n,
      unitPriceMinor: 1200n,
      priceSource: 'direct',
      exchangeRateId: null,
    });
    expect(exchangeRates.findLatest).not.toHaveBeenCalled();
  });

  it('uses an explicit EUR price directly', async () => {
    const price = await service.resolveUnitPrice(
      { gbpMinor: 1200, eurMinor: 1400 },
      'EUR',
      at,
    );

    expect(price.unitPriceMinor).toBe(1400n);
    expect(price.originalCurrency).toBe('EUR');
    expect(price.priceSource).toBe('direct');
  });

  it('treats a zero direct price as explicit and prioritizes direct prices', async () => {
    const price = await service.resolveUnitPrice(
      { gbpMinor: 0, eurMinor: 1400 },
      'GBP',
      at,
    );

    expect(price.unitPriceMinor).toBe(0n);
    expect(price.priceSource).toBe('direct');
    expect(exchangeRates.findLatest).not.toHaveBeenCalled();
  });

  it('converts GBP to EUR using an exact rate', async () => {
    exchangeRates.findLatest.mockResolvedValue({
      id: 'gbp-eur',
      rate: '1.1700000000',
      effectiveAt: at,
    });

    await expect(
      service.resolveUnitPrice(
        { gbpMinor: 1000, eurMinor: null },
        'EUR',
        at,
      ),
    ).resolves.toMatchObject({
      originalCurrency: 'GBP',
      originalUnitPriceMinor: 1000n,
      unitPriceMinor: 1170n,
      priceSource: 'converted',
      exchangeRateId: 'gbp-eur',
      exchangeRate: '1.1700000000',
      exchangeRateEffectiveAt: at,
    });
  });

  it('converts EUR to GBP using an exact rate', async () => {
    exchangeRates.findLatest.mockResolvedValue({
      id: 'eur-gbp',
      rate: '0.8547008547',
      effectiveAt: at,
    });

    const price = await service.resolveUnitPrice(
      { gbpMinor: null, eurMinor: 10000 },
      'GBP',
      at,
    );

    expect(price.unitPriceMinor).toBe(8547n);
    expect(price.originalCurrency).toBe('EUR');
  });

  it('rounds converted unit prices HALF_UP', async () => {
    exchangeRates.findLatest.mockResolvedValue({
      id: 'half',
      rate: '1.5',
      effectiveAt: at,
    });

    const price = await service.resolveUnitPrice(
      { gbpMinor: 1, eurMinor: null },
      'EUR',
      at,
    );

    expect(price.unitPriceMinor).toBe(2n);
  });

  it('rejects when both prices are missing', async () => {
    await expect(
      service.resolveUnitPrice({ gbpMinor: null, eurMinor: null }, 'GBP', at),
    ).rejects.toMatchObject({
      status: 422,
      response: { code: 'price_unavailable' },
    });
  });

  it('surfaces missing exchange rates', async () => {
    exchangeRates.findLatest.mockRejectedValue({
      status: 422,
      response: { code: 'exchange_rate_unavailable' },
    });

    await expect(
      service.resolveUnitPrice(
        { gbpMinor: 1000, eurMinor: null },
        'EUR',
        at,
      ),
    ).rejects.toMatchObject({
      response: { code: 'exchange_rate_unavailable' },
    });
  });
});
