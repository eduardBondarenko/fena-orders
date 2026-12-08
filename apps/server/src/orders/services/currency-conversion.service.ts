import { HttpStatus, Injectable } from '@nestjs/common';
import type { Currency, PriceSource } from '@fena/contracts';

import { BusinessException } from '../../common/business-exception.js';
import {
  type ExchangeRateSnapshot,
  ExchangeRatesService,
} from './exchange-rates.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  assertPostgresBigint,
  decimalToRational,
  roundHalfUp,
} from './money.js';

export interface ProductPrices {
  gbpMinor: number | null;
  eurMinor: number | null;
}

export interface ResolvedUnitPrice {
  currency: Currency;
  originalCurrency: Currency;
  originalUnitPriceMinor: bigint;
  unitPriceMinor: bigint;
  priceSource: PriceSource;
  exchangeRateId: string | null;
  exchangeRate: string | null;
  exchangeRateEffectiveAt: Date | null;
}

function priceForCurrency(
  prices: ProductPrices,
  currency: Currency,
): number | null {
  return currency === 'GBP' ? prices.gbpMinor : prices.eurMinor;
}

function alternativeCurrency(currency: Currency): Currency {
  return currency === 'GBP' ? 'EUR' : 'GBP';
}

@Injectable()
export class CurrencyConversionService {
  constructor(private readonly exchangeRates: ExchangeRatesService) {}

  async resolveUnitPrice(
    prices: ProductPrices,
    currency: Currency,
    at: Date,
    client?: Pick<Prisma.TransactionClient, 'exchangeRate'>,
  ): Promise<ResolvedUnitPrice> {
    const directPrice = priceForCurrency(prices, currency);
    if (directPrice !== null) {
      if (!Number.isSafeInteger(directPrice) || directPrice < 0) {
        throw new BusinessException(
          'price_unavailable',
          HttpStatus.UNPROCESSABLE_ENTITY,
          'Product price is invalid',
        );
      }

      const price = assertPostgresBigint(BigInt(directPrice));
      return {
        currency,
        originalCurrency: currency,
        originalUnitPriceMinor: price,
        unitPriceMinor: price,
        priceSource: 'direct',
        exchangeRateId: null,
        exchangeRate: null,
        exchangeRateEffectiveAt: null,
      };
    }

    const alternative = alternativeCurrency(currency);
    const originalPrice = priceForCurrency(prices, alternative);
    if (originalPrice === null) {
      throw new BusinessException(
        'price_unavailable',
        HttpStatus.UNPROCESSABLE_ENTITY,
        'Product has no price available for conversion',
      );
    }
    if (!Number.isSafeInteger(originalPrice) || originalPrice < 0) {
      throw new BusinessException(
        'price_unavailable',
        HttpStatus.UNPROCESSABLE_ENTITY,
        'Product price is invalid',
      );
    }

    const rate = await this.exchangeRates.findLatest(
      alternative,
      currency,
      at,
      client,
    );
    const convertedPrice = this.convert(
      BigInt(originalPrice),
      rate,
    );

    return {
      currency,
      originalCurrency: alternative,
      originalUnitPriceMinor: BigInt(originalPrice),
      unitPriceMinor: convertedPrice,
      priceSource: 'converted',
      exchangeRateId: rate.id,
      exchangeRate: rate.rate,
      exchangeRateEffectiveAt: rate.effectiveAt,
    };
  }

  private convert(
    amount: bigint,
    rate: ExchangeRateSnapshot,
  ): bigint {
    const rationalRate = decimalToRational(rate.rate);
    if (rationalRate.numerator <= 0n) {
      throw new BusinessException(
        'exchange_rate_unavailable',
        HttpStatus.UNPROCESSABLE_ENTITY,
        'Exchange rate must be positive',
      );
    }

    return assertPostgresBigint(
      roundHalfUp(
        amount * rationalRate.numerator,
        rationalRate.denominator,
      ),
    );
  }
}
