import { HttpStatus, Injectable } from '@nestjs/common';
import type {
  ProductAvailability,
  ProductCategory,
  ProductResponse,
} from '@fena/contracts';
import type { Product as PrismaProduct } from '../generated/prisma/client.js';

import { BusinessException } from '../common/business-exception.js';
import { PrismaService } from '../prisma/prisma.service.js';

type CatalogueProduct = Pick<
  PrismaProduct,
  | 'id'
  | 'name'
  | 'shortDescription'
  | 'category'
  | 'inStock'
  | 'reservedStock'
  | 'allowSellingWhenOutOfStock'
  | 'gbpMinor'
  | 'eurMinor'
>;

const productSelection = {
  id: true,
  name: true,
  shortDescription: true,
  category: true,
  inStock: true,
  reservedStock: true,
  allowSellingWhenOutOfStock: true,
  gbpMinor: true,
  eurMinor: true,
} as const;

function mapCategory(
  category: CatalogueProduct['category'],
): ProductCategory | null {
  switch (category) {
    case 'FURNITURE':
      return 'furniture';
    case 'ELECTRONICS':
      return 'electronics';
    case null:
      return null;
    default:
      throw new Error('Unsupported product category');
  }
}

function mapProduct(product: CatalogueProduct): ProductResponse {
  const availableStock = product.inStock - product.reservedStock;
  let availability: ProductAvailability;

  if (availableStock > 0) {
    availability = 'in_stock';
  } else if (availableStock === 0 && product.allowSellingWhenOutOfStock) {
    availability = 'backorder_available';
  } else {
    availability = 'out_of_stock';
  }

  return {
    id: product.id,
    name: product.name,
    shortDescription: product.shortDescription,
    category: mapCategory(product.category),
    inStock: product.inStock,
    reservedStock: product.reservedStock,
    availableStock,
    allowSellingWhenOutOfStock: product.allowSellingWhenOutOfStock,
    availability,
    priceList: {
      gbpMinor: product.gbpMinor,
      eurMinor: product.eurMinor,
    },
  };
}

@Injectable()
export class ProductsService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(): Promise<ProductResponse[]> {
    const products = await this.prisma.product.findMany({
      select: productSelection,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });

    return products.map(mapProduct);
  }

  async findById(id: string): Promise<ProductResponse> {
    const product = await this.prisma.product.findUnique({
      where: { id },
      select: productSelection,
    });

    if (!product) {
      throw new BusinessException(
        'product_not_found',
        HttpStatus.NOT_FOUND,
        'Product not found',
      );
    }

    return mapProduct(product);
  }
}
