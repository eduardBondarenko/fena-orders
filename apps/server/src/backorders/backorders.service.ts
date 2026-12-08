import { createHash } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { HttpStatus, Injectable } from '@nestjs/common';
import type {
  BackorderListResponse,
  BackorderResponse,
} from '@fena/contracts';
import type { Prisma as PrismaTypes } from '../generated/prisma/client.js';
import {
  BackorderStatus,
  OutboxEventType,
  OutboxStatus,
} from '../generated/prisma/enums.js';

import { BusinessException } from '../common/business-exception.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TransactionRunner } from '../orders/services/transaction-runner.service.js';
import type { OrderListQueryDto } from '../orders/dto/order-quote.dto.js';
import type { CreateBackorderDto } from './dto/create-backorder.dto.js';

type Transaction = PrismaTypes.TransactionClient;

@Injectable()
export class BackordersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly transactions: TransactionRunner,
    private readonly config: ConfigService,
  ) {}

  async create(
    request: CreateBackorderDto,
    requestedIdempotencyKey: string | undefined,
  ): Promise<{ backorder: BackorderResponse; replayed: boolean }> {
    const email = request.email.trim().toLowerCase();
    const productId = request.productId.toLowerCase();
    const comment =
      request.comment === undefined || request.comment.trim().length === 0
        ? null
        : request.comment.trim();
    const idempotencyKey = this.validateIdempotencyKey(
      requestedIdempotencyKey,
    );
    const requestHash = createHash('sha256')
      .update(JSON.stringify({ email, productId, quantity: request.quantity, comment }))
      .digest('hex');

    return this.transactions.run((transaction) =>
      this.createInTransaction(
        transaction,
        { email, productId, quantity: request.quantity, comment },
        idempotencyKey,
        requestHash,
      ),
    );
  }

  async findAll(query: OrderListQueryDto): Promise<BackorderListResponse> {
    const where = query.email
      ? { customerEmail: query.email.trim().toLowerCase() }
      : undefined;
    const [requests, total] = await Promise.all([
      this.prisma.backorderRequest.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.backorderRequest.count({ where }),
    ]);
    return {
      items: requests.map((record) => this.toResponse(record)),
      page: query.page,
      limit: query.limit,
      total,
    };
  }

  async findById(id: string): Promise<BackorderResponse> {
    const record = await this.prisma.backorderRequest.findUnique({
      where: { id },
    });
    if (!record) {
      throw new BusinessException(
        'backorder_not_found',
        HttpStatus.NOT_FOUND,
        'Backorder request not found',
      );
    }
    return this.toResponse(record);
  }

  private async createInTransaction(
    transaction: Transaction,
    request: {
      email: string;
      productId: string;
      quantity: number;
      comment: string | null;
    },
    idempotencyKey: string,
    requestHash: string,
  ): Promise<{ backorder: BackorderResponse; replayed: boolean }> {
    const customerRows = await transaction.$queryRaw<
      Array<{ id: string; name: string; email: string }>
    >`
      SELECT id, name, email FROM customers
      WHERE email = ${request.email}
      FOR UPDATE
    `;
    const customer = customerRows[0];
    if (!customer) {
      throw new BusinessException(
        'customer_not_found',
        HttpStatus.NOT_FOUND,
        'Customer not found',
      );
    }

    const existing = await transaction.backorderRequest.findUnique({
      where: {
        customerId_idempotencyKey: {
          customerId: customer.id,
          idempotencyKey,
        },
      },
    });
    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw new BusinessException(
          'idempotency_conflict',
          HttpStatus.CONFLICT,
          'Idempotency key was already used with a different request',
        );
      }
      return { backorder: this.toResponse(existing), replayed: true };
    }

    const productRows = await transaction.$queryRaw<
      Array<{ id: string; name: string; inStock: number; reservedStock: number; allowSellingWhenOutOfStock: boolean }>
    >`
      SELECT id, name, in_stock AS "inStock", reserved_stock AS "reservedStock",
        allow_selling_when_out_of_stock AS "allowSellingWhenOutOfStock"
      FROM products WHERE id = ${request.productId}::uuid FOR UPDATE
    `;
    const product = productRows[0];
    if (!product) {
      throw new BusinessException(
        'product_not_found',
        HttpStatus.NOT_FOUND,
        'Product not found',
      );
    }

    const availableStock = product.inStock - product.reservedStock;
    if (availableStock > 0) {
      throw new BusinessException(
        'product_available',
        HttpStatus.CONFLICT,
        'Product has available inventory; use the regular order workflow',
      );
    }
    if (!product.allowSellingWhenOutOfStock) {
      throw new BusinessException(
        'backorder_not_allowed',
        HttpStatus.CONFLICT,
        'Product does not accept supply requests',
      );
    }

    const timestampRows = await transaction.$queryRaw<
      Array<{ createdAt: Date }>
    >`SELECT clock_timestamp() AS "createdAt"`;
    const createdAt = timestampRows[0]?.createdAt;
    if (!createdAt) {
      throw new Error('Database did not return the current timestamp');
    }

    const backorder = await transaction.backorderRequest.create({
      data: {
        customerId: customer.id,
        customerEmail: customer.email,
        productId: product.id,
        productName: product.name,
        quantity: request.quantity,
        comment: request.comment,
        status: BackorderStatus.PENDING_REVIEW,
        idempotencyKey,
        requestHash,
        createdAt,
        updatedAt: createdAt,
      },
    });

    await this.persistOutboxEvent(
      transaction,
      backorder,
      customer.name,
    );

    return { backorder: this.toResponse(backorder), replayed: false };
  }

  async persistOutboxEvent(
    transaction: Transaction,
    request: PrismaTypes.BackorderRequestGetPayload<object>,
    customerName: string,
  ): Promise<void> {
    await transaction.outboxEvent.create({
      data: {
        eventType: OutboxEventType.BACKORDER_REQUEST_CREATED,
        aggregateId: request.id,
        status: OutboxStatus.PENDING,
        maxAttempts: this.emailMaxAttempts(),
        payload: {
          backorderRequestId: request.id,
          customerName,
          customerEmail: request.customerEmail,
          productName: request.productName,
          quantity: request.quantity,
          createdAt: request.createdAt.toISOString(),
          notification: {
            received: true,
            availabilityUnderReview: true,
            responseTimeBusinessDays: { minimum: 2, maximum: 3 },
            paymentTaken: false,
            guarantees: {
              availability: false,
              price: false,
              delivery: false,
            },
          },
        },
      },
    });
  }

  private toResponse(
    request: PrismaTypes.BackorderRequestGetPayload<object>,
  ): BackorderResponse {
    return {
      id: request.id,
      customerEmail: request.customerEmail,
      productId: request.productId,
      productName: request.productName,
      quantity: request.quantity,
      comment: request.comment,
      status: request.status.toLowerCase() as BackorderResponse['status'],
      createdAt: request.createdAt.toISOString(),
      updatedAt: request.updatedAt.toISOString(),
    };
  }

  private validateIdempotencyKey(value: string | undefined): string {
    const key = value?.trim();
    if (!key || key.length > 255) {
      throw new BusinessException(
        'invalid_request',
        HttpStatus.BAD_REQUEST,
        'A valid Idempotency-Key header is required',
      );
    }
    return key;
  }

  private emailMaxAttempts(): number {
    const configured = this.config.get<string>('EMAIL_MAX_ATTEMPTS');
    const attempts = configured === undefined ? 5 : Number(configured);
    if (
      !Number.isSafeInteger(attempts) ||
      attempts <= 0 ||
      attempts > 2_147_483_647
    ) {
      throw new Error('EMAIL_MAX_ATTEMPTS must be a positive 32-bit integer');
    }
    return attempts;
  }
}
