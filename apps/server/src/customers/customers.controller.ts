import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import type { CustomerLookupResponse } from '@fena/contracts';

import { CustomerLookupDto } from './dto/customer-lookup.dto.js';
import { CustomersService } from './customers.service.js';

@Controller('customers')
export class CustomersController {
  constructor(private readonly customersService: CustomersService) {}

  @Post('lookup')
  @HttpCode(HttpStatus.OK)
  lookup(
    @Body() request: CustomerLookupDto,
  ): Promise<CustomerLookupResponse> {
    return this.customersService.lookupByEmail(request.email);
  }
}
