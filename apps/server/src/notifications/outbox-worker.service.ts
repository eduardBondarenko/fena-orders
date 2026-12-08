import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OutboxNotificationService } from './outbox-notification.service.js';

const OUTBOX_BATCH_SIZE = 10;

@Injectable()
export class OutboxWorkerService implements OnModuleDestroy {
  private readonly logger = new Logger(OutboxWorkerService.name);
  private timer: NodeJS.Timeout | undefined;
  private activePoll: Promise<void> | undefined;
  private stopping = false;

  constructor(
    private readonly config: ConfigService,
    private readonly notifications: OutboxNotificationService,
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
    this.logger.log(`Outbox notification worker started (poll interval: ${interval}ms)`);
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
    if (wasRunning) this.logger.log('Outbox notification worker stopped');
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
    for (let count = 0; count < OUTBOX_BATCH_SIZE && !this.stopping; count += 1) {
      try {
        const processed = await this.notifications.processNext();
        if (!processed) return;
      } catch (error: unknown) {
        const code =
          typeof error === 'object' && error !== null && 'code' in error
            ? String(error.code)
            : 'unknown';
        this.logger.error(`Outbox notification polling failed (error code: ${code})`);
      }
    }
  }

  private pollInterval(): number {
    const configured = this.config.get<string>('OUTBOX_POLL_INTERVAL_MS');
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
        'OUTBOX_POLL_INTERVAL_MS must be a positive integer no greater than 2147483647',
      );
    }
    return interval;
  }
}
