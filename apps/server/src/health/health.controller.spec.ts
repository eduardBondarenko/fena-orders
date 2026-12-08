import { Test, TestingModule } from '@nestjs/testing';
import { ServiceUnavailableException } from '@nestjs/common';

import { HealthController } from './health.controller.js';
import { PrismaService } from '../prisma/prisma.service.js';

describe('HealthController', () => {
  let healthController: HealthController;
  const prismaService = {
    $queryRaw: vi.fn(),
  };

  beforeEach(async () => {
    prismaService.$queryRaw.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        {
          provide: PrismaService,
          useValue: prismaService,
        },
      ],
    }).compile();

    healthController = module.get<HealthController>(HealthController);
  });

  it('returns a healthy response when the database query succeeds', async () => {
    prismaService.$queryRaw.mockResolvedValue([{ '?column?': 1 }]);

    await expect(healthController.check()).resolves.toEqual({
      status: 'ok',
      database: 'connected',
    });
    expect(prismaService.$queryRaw).toHaveBeenCalledOnce();
  });

  it('throws HTTP 503 when the database query fails', async () => {
    prismaService.$queryRaw.mockRejectedValue(new Error('Database unavailable'));

    const healthCheck = healthController.check();

    await expect(healthCheck).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    await expect(healthCheck).rejects.toMatchObject({ status: 503 });
    expect(prismaService.$queryRaw).toHaveBeenCalledOnce();
  });
});
