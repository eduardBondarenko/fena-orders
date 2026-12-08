import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma as PrismaTypes } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { OrderExpirationService } from './order-expiration.service.js';
import { TransactionRunner } from './transaction-runner.service.js';

const EXPIRATION_BATCH_SIZE = 25;

@Injectable()
export class ExpirationWorkerService implements OnModuleDestroy {
  private readonly logger = new Logger(ExpirationWorkerService.name);
  private timer: NodeJS.Timeout | undefined;
  private activePoll: Promise<void> | undefined;
  private stopping = false;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly transactions: TransactionRunner,
    private readonly expiration: OrderExpirationService,
  ) {}

  start(pollIntervalOverride?: number): void {
    if (this.timer) return;
    this.stopping = false;
    const interval =
      pollIntervalOverride === undefined
        ? this.pollInterval()
        : this.validatePollInterval(pollIntervalOverride);
    this.timer = setInterval(() => {
      void this.poll();
    }, interval);
    this.logger.log(`Order expiration worker started (poll interval: ${interval}ms)`);
    void this.poll();
  }

  async stop(): Promise<void> {
    const wasRunning = this.timer !== undefined || this.activePoll !== undefined;
    this.stopping = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    await this.activePoll;
    if (wasRunning) this.logger.log('Order expiration worker stopped');
  }

  async onModuleDestroy(): Promise<void> {
    await this.stop();
  }

  async poll(): Promise<void> {
    if (this.stopping) return;
    if (this.activePoll) return this.activePoll;
    this.activePoll = this.pollBatch();
    try {
      await this.activePoll;
    } finally {
      this.activePoll = undefined;
    }
  }

  private async pollBatch(): Promise<void> {
    try {
      const candidates = await this.prisma.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM orders
        WHERE payment_status = 'pending' AND expires_at <= clock_timestamp()
        ORDER BY expires_at ASC, id ASC
        LIMIT ${EXPIRATION_BATCH_SIZE}
      `;
      for (const candidate of candidates) {
        if (this.stopping) return;
        try {
          await this.transactions.run((transaction) =>
            this.expireCandidate(transaction, candidate.id),
          );
        } catch (error: unknown) {
          this.logRecoverableError('Failed to expire an order', error);
        }
      }
    } catch (error: unknown) {
      this.logRecoverableError('Expiration polling failed', error);
    }
  }

  private async expireCandidate(
    transaction: PrismaTypes.TransactionClient,
    orderId: string,
  ): Promise<void> {
    const claimed = await transaction.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM orders
      WHERE id = ${orderId}::uuid
        AND payment_status = 'pending'
        AND expires_at <= clock_timestamp()
      FOR UPDATE SKIP LOCKED
    `;
    if (claimed.length === 0) return;

    const order = await this.expiration.loadOrder(transaction, orderId);
    if (!order) return;
    const state = await this.expiration.lockResourcesAndRefresh(
      transaction,
      order,
    );
    await this.expiration.expireIfOverdue(transaction, state);
  }

  private pollInterval(): number {
    const configured = this.config.get<string>('EXPIRATION_POLL_INTERVAL_MS');
    const interval = configured === undefined ? 1000 : Number(configured);
    return this.validatePollInterval(interval);
  }

  private validatePollInterval(interval: number): number {
    if (
      !Number.isSafeInteger(interval) ||
      interval <= 0 ||
      interval > 2_147_483_647
    ) {
      throw new Error(
        'EXPIRATION_POLL_INTERVAL_MS must be a positive integer no greater than 2147483647',
      );
    }
    return interval;
  }

  private logRecoverableError(context: string, error: unknown): void {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String(error.code)
        : 'unknown';
    this.logger.error(`${context} (error code: ${code})`);
  }
}
