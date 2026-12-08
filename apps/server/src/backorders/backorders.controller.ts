import {
  Body,
  Controller,
  Get,
  Headers,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import type {
  BackorderListResponse,
  BackorderResponse,
} from '@fena/contracts';

import { OrderListQueryDto } from '../orders/dto/order-quote.dto.js';
import { CreateBackorderDto } from './dto/create-backorder.dto.js';
import { BackordersService } from './backorders.service.js';

@Controller('backorder-requests')
export class BackordersController {
  constructor(private readonly backorders: BackordersService) {}

  @Post()
  async create(
    @Body() request: CreateBackorderDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<BackorderResponse> {
    const result = await this.backorders.create(request, idempotencyKey);
    response.status(result.replayed ? HttpStatus.OK : HttpStatus.CREATED);
    return result.backorder;
  }

  @Get()
  findAll(
    @Query() query: OrderListQueryDto,
  ): Promise<BackorderListResponse> {
    return this.backorders.findAll(query);
  }

  @Get(':id')
  findById(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ): Promise<BackorderResponse> {
    return this.backorders.findById(id);
  }
}
