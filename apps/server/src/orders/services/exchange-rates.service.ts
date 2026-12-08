import { HttpStatus, Injectable } from '@nestjs/common';
import type { Currency } from '@fena/contracts';
import type { Prisma } from '../../generated/prisma/client.js';

import { BusinessException } from '../../common/business-exception.js';
import { PrismaService } from '../../prisma/prisma.service.js';

export interface ExchangeRateSnapshot {
  id: string;
  rate: string;
  effectiveAt: Date;
}

type ExchangeRateReader = Pick<Prisma.TransactionClient, 'exchangeRate'>;

@Injectable()
export class ExchangeRatesService {
  constructor(private readonly prisma: PrismaService) {}

  async findLatest(
    baseCurrency: Currency,
    quoteCurrency: Currency,
    at: Date,
    client: ExchangeRateReader = this.prisma,
  ): Promise<ExchangeRateSnapshot> {
    const exchangeRate = await client.exchangeRate.findFirst({
      where: {
        baseCurrency,
        quoteCurrency,
        effectiveAt: { lte: at },
      },
      orderBy: [{ effectiveAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        rate: true,
        effectiveAt: true,
      },
    });

    if (!exchangeRate) {
      throw new BusinessException(
        'exchange_rate_unavailable',
        HttpStatus.UNPROCESSABLE_ENTITY,
        'No applicable exchange rate is available',
      );
    }

    return {
      id: exchangeRate.id,
      rate: exchangeRate.rate.toString(),
      effectiveAt: exchangeRate.effectiveAt,
    };
  }
}
