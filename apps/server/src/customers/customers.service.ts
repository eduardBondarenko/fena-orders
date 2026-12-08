import { HttpStatus, Injectable } from '@nestjs/common';
import type { CustomerLookupResponse } from '@fena/contracts';

import { BusinessException } from '../common/business-exception.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface CustomerForOrder extends CustomerLookupResponse {
  id: string;
}

@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService) {}

  async lookupByEmail(email: string): Promise<CustomerLookupResponse> {
    const customer = await this.lookupForOrder(email);
    return {
      name: customer.name,
      email: customer.email,
      deliveryCountry: customer.deliveryCountry,
      orderCurrency: customer.orderCurrency,
    };
  }

  async lookupForOrder(email: string): Promise<CustomerForOrder> {
    const customer = await this.prisma.customer.findUnique({
      where: { email },
      select: {
        id: true,
        name: true,
        email: true,
        deliveryCountry: true,
        orderCurrency: true,
      },
    });

    if (!customer) {
      throw new BusinessException(
        'customer_not_found',
        HttpStatus.NOT_FOUND,
        'Customer not found',
      );
    }

    return customer;
  }
}
