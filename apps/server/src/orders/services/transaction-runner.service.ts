import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import type { Prisma as PrismaTypes } from '../../generated/prisma/client.js';

import { BusinessException } from '../../common/business-exception.js';
import { PrismaService } from '../../prisma/prisma.service.js';

@Injectable()
export class TransactionRunner {
  constructor(private readonly prisma: PrismaService) {}

  async run<T>(
    operation: (transaction: PrismaTypes.TransactionClient) => Promise<T>,
  ): Promise<T> {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        return await this.prisma.$transaction(operation, {
          isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        });
      } catch (error: unknown) {
        if (!this.isTransient(error)) throw error;
        if (attempt === 3) {
          throw new BusinessException(
            'transaction_failed',
            HttpStatus.SERVICE_UNAVAILABLE,
            'Transaction could not be completed; retry the request',
          );
        }
      }
    }

    throw new BusinessException(
      'transaction_failed',
      HttpStatus.SERVICE_UNAVAILABLE,
      'Transaction could not be completed; retry the request',
    );
  }

  private isTransient(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false;
    const candidate = error as {
      code?: unknown;
      meta?: { code?: unknown };
    };
    return (
      candidate.code === 'P2034' ||
      candidate.code === '40P01' ||
      candidate.code === '40001' ||
      candidate.meta?.code === '40P01' ||
      candidate.meta?.code === '40001'
    );
  }
}
