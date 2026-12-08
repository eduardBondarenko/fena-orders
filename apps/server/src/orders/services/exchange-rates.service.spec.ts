import { Test, TestingModule } from '@nestjs/testing';

import { PrismaService } from '../../prisma/prisma.service.js';
import { ExchangeRatesService } from './exchange-rates.service.js';

describe('ExchangeRatesService', () => {
  let service: ExchangeRatesService;
  const prismaService = {
    exchangeRate: {
      findFirst: vi.fn(),
    },
  };

  beforeEach(async () => {
    prismaService.exchangeRate.findFirst.mockReset();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ExchangeRatesService,
        { provide: PrismaService, useValue: prismaService },
      ],
    }).compile();
    service = module.get<ExchangeRatesService>(ExchangeRatesService);
  });

  it('selects the latest rate effective at or before the calculation time', async () => {
    const calculatedAt = new Date('2026-12-08T12:00:00.000Z');
    const effectiveAt = new Date('2026-12-01T00:00:00.000Z');
    prismaService.exchangeRate.findFirst.mockResolvedValue({
      id: 'rate-id',
      rate: { toString: () => '1.1700000000' },
      effectiveAt,
    });

    await expect(service.findLatest('GBP', 'EUR', calculatedAt)).resolves.toEqual({
      id: 'rate-id',
      rate: '1.1700000000',
      effectiveAt,
    });
    expect(prismaService.exchangeRate.findFirst).toHaveBeenCalledWith({
      where: {
        baseCurrency: 'GBP',
        quoteCurrency: 'EUR',
        effectiveAt: { lte: calculatedAt },
      },
      orderBy: [{ effectiveAt: 'desc' }, { id: 'desc' }],
      select: { id: true, rate: true, effectiveAt: true },
    });
  });

  it('rejects when there is no applicable rate', async () => {
    prismaService.exchangeRate.findFirst.mockResolvedValue(null);

    await expect(
      service.findLatest('GBP', 'EUR', new Date()),
    ).rejects.toMatchObject({
      status: 422,
      response: { code: 'exchange_rate_unavailable' },
    });
  });
});
