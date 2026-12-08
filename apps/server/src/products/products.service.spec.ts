import { Test, TestingModule } from '@nestjs/testing';

import { BusinessException } from '../common/business-exception.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ProductsService } from './products.service.js';

describe('ProductsService', () => {
  let productsService: ProductsService;
  const prismaService = {
    product: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
    },
  };

  beforeEach(async () => {
    prismaService.product.findMany.mockReset();
    prismaService.product.findUnique.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProductsService,
        { provide: PrismaService, useValue: prismaService },
      ],
    }).compile();

    productsService = module.get<ProductsService>(ProductsService);
  });

  it('returns catalogue products in deterministic order with public category and price mapping', async () => {
    prismaService.product.findMany.mockResolvedValue([
      {
        id: '00000000-0000-4000-8000-000000000101',
        name: 'Chair',
        shortDescription: 'Office chair',
        category: 'FURNITURE',
        inStock: 10,
        reservedStock: 3,
        allowSellingWhenOutOfStock: false,
        gbpMinor: 12000,
        eurMinor: null,
      },
      {
        id: '00000000-0000-4000-8000-000000000102',
        name: 'Monitor',
        shortDescription: 'Display',
        category: 'ELECTRONICS',
        inStock: 0,
        reservedStock: 0,
        allowSellingWhenOutOfStock: true,
        gbpMinor: null,
        eurMinor: 29000,
      },
      {
        id: '00000000-0000-4000-8000-000000000103',
        name: 'Lamp',
        shortDescription: 'Desk lamp',
        category: null,
        inStock: 0,
        reservedStock: 0,
        allowSellingWhenOutOfStock: false,
        gbpMinor: null,
        eurMinor: null,
      },
    ]);

    await expect(productsService.findAll()).resolves.toEqual([
      {
        id: '00000000-0000-4000-8000-000000000101',
        name: 'Chair',
        shortDescription: 'Office chair',
        category: 'furniture',
        inStock: 10,
        reservedStock: 3,
        availableStock: 7,
        allowSellingWhenOutOfStock: false,
        availability: 'in_stock',
        priceList: { gbpMinor: 12000, eurMinor: null },
      },
      {
        id: '00000000-0000-4000-8000-000000000102',
        name: 'Monitor',
        shortDescription: 'Display',
        category: 'electronics',
        inStock: 0,
        reservedStock: 0,
        availableStock: 0,
        allowSellingWhenOutOfStock: true,
        availability: 'backorder_available',
        priceList: { gbpMinor: null, eurMinor: 29000 },
      },
      {
        id: '00000000-0000-4000-8000-000000000103',
        name: 'Lamp',
        shortDescription: 'Desk lamp',
        category: null,
        inStock: 0,
        reservedStock: 0,
        availableStock: 0,
        allowSellingWhenOutOfStock: false,
        availability: 'out_of_stock',
        priceList: { gbpMinor: null, eurMinor: null },
      },
    ]);
    expect(prismaService.product.findMany).toHaveBeenCalledWith({
      select: {
        id: true,
        name: true,
        shortDescription: true,
        category: true,
        inStock: true,
        reservedStock: true,
        allowSellingWhenOutOfStock: true,
        gbpMinor: true,
        eurMinor: true,
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
  });

  it('returns product details', async () => {
    prismaService.product.findUnique.mockResolvedValue({
      id: '00000000-0000-4000-8000-000000000101',
      name: 'Chair',
      shortDescription: 'Office chair',
      category: 'FURNITURE',
      inStock: 2,
      reservedStock: 2,
      allowSellingWhenOutOfStock: false,
      gbpMinor: 12000,
      eurMinor: 14000,
    });

    await expect(
      productsService.findById('00000000-0000-4000-8000-000000000101'),
    ).resolves.toMatchObject({
      availableStock: 0,
      availability: 'out_of_stock',
      category: 'furniture',
    });
  });

  it('throws not found when a product does not exist', async () => {
    prismaService.product.findUnique.mockResolvedValue(null);

    await expect(
      productsService.findById('00000000-0000-4000-8000-000000000101'),
    ).rejects.toBeInstanceOf(BusinessException);
    await expect(
      productsService.findById('00000000-0000-4000-8000-000000000101'),
    ).rejects.toMatchObject({ response: { code: 'product_not_found' } });
  });
});
