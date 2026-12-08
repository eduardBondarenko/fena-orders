import { Test, TestingModule } from '@nestjs/testing';

import { BusinessException } from '../common/business-exception.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CustomersService } from './customers.service.js';

describe('CustomersService', () => {
  let customersService: CustomersService;
  const prismaService = {
    customer: {
      findUnique: vi.fn(),
    },
  };

  beforeEach(async () => {
    prismaService.customer.findUnique.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CustomersService,
        { provide: PrismaService, useValue: prismaService },
      ],
    }).compile();

    customersService = module.get<CustomersService>(CustomersService);
  });

  it('returns only checkout customer fields for an existing customer', async () => {
    const customer = {
      name: 'John Smith',
      email: 'john@example.com',
      deliveryCountry: 'GB',
      orderCurrency: 'GBP',
    };
    prismaService.customer.findUnique.mockResolvedValue(customer);

    await expect(
      customersService.lookupByEmail('john@example.com'),
    ).resolves.toEqual(customer);
    expect(prismaService.customer.findUnique).toHaveBeenCalledWith({
      where: { email: 'john@example.com' },
      select: {
        id: true,
        name: true,
        email: true,
        deliveryCountry: true,
        orderCurrency: true,
      },
    });
  });

  it('throws not found when no customer matches', async () => {
    prismaService.customer.findUnique.mockResolvedValue(null);

    await expect(
      customersService.lookupByEmail('unknown@example.com'),
    ).rejects.toBeInstanceOf(BusinessException);
    await expect(
      customersService.lookupByEmail('unknown@example.com'),
    ).rejects.toMatchObject({ response: { code: 'customer_not_found' } });
  });
});
