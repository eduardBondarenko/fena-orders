import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma as PrismaTypes } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

const FINAL_LEASE_REAP_LIMIT = 10;

export interface ClaimedOutboxEvent {
  id: string;
  eventType: string;
  payload: unknown;
  attempts: number;
  maxAttempts: number;
  lockToken: string;
}

@Injectable()
export class OutboxService {
  private readonly leaseMs: number;
  private readonly retryBaseDelayMs: number;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.leaseMs = this.readPositiveInteger(config, 'OUTBOX_LEASE_MS', 30_000);
    this.retryBaseDelayMs = this.readPositiveInteger(
      config,
      'EMAIL_RETRY_BASE_DELAY_MS',
      5_000,
    );
  }

  async claimNext(
    eventId?: string,
  ): Promise<ClaimedOutboxEvent | undefined> {
    return this.prisma.$transaction(
      async (transaction: PrismaTypes.TransactionClient) => {
        await transaction.$executeRaw`
          WITH exhausted AS (
            SELECT id
            FROM outbox_events
            WHERE status = 'processing'
              AND locked_until <= clock_timestamp()
              AND attempts >= max_attempts
              AND (${eventId ?? null}::uuid IS NULL OR id = ${eventId ?? null}::uuid)
            ORDER BY locked_until ASC, id ASC
            LIMIT ${FINAL_LEASE_REAP_LIMIT}
            FOR UPDATE SKIP LOCKED
          )
          UPDATE outbox_events AS event
          SET status = 'failed',
              locked_until = NULL,
              lock_token = NULL,
              last_error = 'Delivery outcome uncertain: final attempt lease expired'
          FROM exhausted
          WHERE event.id = exhausted.id
        `;

        const token = randomUUID();
        const claimed = await transaction.$queryRaw<ClaimedOutboxEvent[]>`
          WITH candidate AS (
            SELECT id
            FROM outbox_events
            WHERE (
              (status = 'pending' AND next_attempt_at <= clock_timestamp())
              OR
              (status = 'processing' AND locked_until <= clock_timestamp())
            )
              AND attempts < max_attempts
              AND (${eventId ?? null}::uuid IS NULL OR id = ${eventId ?? null}::uuid)
            ORDER BY next_attempt_at ASC, id ASC
            LIMIT 1
            FOR UPDATE SKIP LOCKED
          )
          UPDATE outbox_events AS event
          SET status = 'processing',
              attempts = event.attempts + 1,
              lock_token = ${token}::uuid,
              locked_until = clock_timestamp() + ${this.leaseMs} * INTERVAL '1 millisecond'
          FROM candidate
          WHERE event.id = candidate.id
          RETURNING
            event.id,
            event.event_type AS "eventType",
            event.payload,
            event.attempts,
            event.max_attempts AS "maxAttempts",
            event.lock_token AS "lockToken"
        `;
        return claimed[0];
      },
    );
  }

  async complete(event: ClaimedOutboxEvent): Promise<boolean> {
    const updated = await this.prisma.$executeRaw`
      UPDATE outbox_events
      SET status = 'processed',
          processed_at = clock_timestamp(),
          locked_until = NULL,
          lock_token = NULL,
          last_error = NULL
      WHERE id = ${event.id}::uuid
        AND status = 'processing'
        AND lock_token = ${event.lockToken}::uuid
        AND locked_until > clock_timestamp()
    `;
    return updated === 1;
  }

  async fail(
    event: ClaimedOutboxEvent,
    error: unknown,
    permanent = false,
  ): Promise<{ updated: boolean; terminal: boolean; delayMs: number }> {
    const terminal = permanent || event.attempts >= event.maxAttempts;
    const delayMs = terminal ? 0 : this.retryDelay(event.attempts);
    const lastError = this.sanitizeError(error);
    const status = terminal ? 'failed' : 'pending';
    const updated = await this.prisma.$executeRaw`
      UPDATE outbox_events
      SET status = ${status}::"OutboxStatus",
          next_attempt_at = CASE
            WHEN ${terminal} THEN next_attempt_at
            ELSE clock_timestamp() + ${delayMs} * INTERVAL '1 millisecond'
          END,
          last_error = ${lastError},
          locked_until = NULL,
          lock_token = NULL
      WHERE id = ${event.id}::uuid
        AND status = 'processing'
        AND lock_token = ${event.lockToken}::uuid
        AND locked_until > clock_timestamp()
    `;
    return { updated: updated === 1, terminal, delayMs };
  }

  private retryDelay(attempts: number): number {
    if (!Number.isSafeInteger(attempts) || attempts <= 0) {
      throw new Error('Outbox attempt count must be a positive integer');
    }
    const cap = 24n * 60n * 60n * 1000n;
    let exponential = BigInt(this.retryBaseDelayMs);
    for (let attempt = 1; attempt < attempts && exponential < cap; attempt += 1) {
      exponential *= 2n;
    }
    return Number(exponential > cap ? cap : exponential);
  }

  private sanitizeError(error: unknown): string {
    const message =
      error instanceof Error ? error.message : 'Unknown notification failure';
    const sanitized = message
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/[^\x20-\x7E]/g, '')
      .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[redacted-email]')
      .trim()
      .slice(0, 500);
    return sanitized || 'Unknown notification failure';
  }

  private readPositiveInteger(
    config: ConfigService,
    name: string,
    defaultValue: number,
  ): number {
    const raw = config.get<string>(name);
    const value = raw === undefined ? defaultValue : Number(raw);
    if (
      !Number.isSafeInteger(value) ||
      value <= 0 ||
      value > 2_147_483_647
    ) {
      throw new Error(`${name} must be a positive 32-bit integer`);
    }
    return value;
  }
}
