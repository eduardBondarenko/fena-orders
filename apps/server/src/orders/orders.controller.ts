import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import type {
  PaymentResponse,
  OrderResponse,
  OrderQuoteResponse,
  OrderListResponse,
} from '@fena/contracts';

import {
  CreateOrderDto,
  OrderListQueryDto,
  OrderQuoteDto,
} from './dto/order-quote.dto.js';
import { OrdersService } from './orders.service.js';
import { PaymentsService } from './payments.service.js';
import { CreatePaymentDto } from './dto/create-payment.dto.js';
import { EmptyRequestDto } from '../backorders/dto/create-backorder.dto.js';
import { RefundsService } from './refunds.service.js';
import type { RefundResultResponse } from '@fena/contracts';

@Controller('orders')
export class OrdersController {
  constructor(
    private readonly ordersService: OrdersService,
    private readonly paymentsService: PaymentsService,
    private readonly refundsService: RefundsService,
  ) {}

  @Post('quote')
  @HttpCode(HttpStatus.OK)
  quote(@Body() request: OrderQuoteDto): Promise<OrderQuoteResponse> {
    return this.ordersService.quote(request);
  }

  @Post()
  async create(
    @Body() request: CreateOrderDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OrderResponse> {
    const result = await this.ordersService.create(request, idempotencyKey);
    response.status(result.replayed ? HttpStatus.OK : HttpStatus.CREATED);
    return result.order;
  }

  @Post(':id/payments')
  async createPayment(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() request: CreatePaymentDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PaymentResponse> {
    const result = await this.paymentsService.create(
      id,
      idempotencyKey,
      request,
    );
    response.status(result.replayed ? HttpStatus.OK : HttpStatus.CREATED);
    return result.response;
  }

  @Post(':id/refund')
  async refund(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() _request: EmptyRequestDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<RefundResultResponse> {
    const result = await this.refundsService.refund(id, idempotencyKey);
    response.status(result.replayed ? HttpStatus.OK : HttpStatus.CREATED);
    return result.response;
  }

  @Get()
  findAll(
    @Query() query: OrderListQueryDto,
  ): Promise<OrderListResponse> {
    return this.ordersService.findAll(query);
  }

  @Get(':id')
  findById(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ): Promise<OrderResponse> {
    return this.ordersService.findById(id);
  }
}
