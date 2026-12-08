import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import type { ProductResponse } from '@fena/contracts';

import { ProductsService } from './products.service.js';

@Controller('products')
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Get()
  findAll(): Promise<ProductResponse[]> {
    return this.productsService.findAll();
  }

  @Get(':id')
  findById(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ): Promise<ProductResponse> {
    return this.productsService.findById(id);
  }
}
