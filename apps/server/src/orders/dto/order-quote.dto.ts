import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import { CustomerLookupDto } from '../../customers/dto/customer-lookup.dto.js';

export const MAX_QUOTE_ITEM_COUNT = 50;
export const MAX_QUANTITY_PER_PRODUCT = 100;

export class OrderQuoteItemDto {
  @IsUUID('4')
  productId!: string;

  @IsInt()
  @Min(1)
  @Max(MAX_QUANTITY_PER_PRODUCT)
  quantity!: number;
}

export class OrderQuoteDto extends CustomerLookupDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_QUOTE_ITEM_COUNT)
  @ValidateNested({ each: true })
  @Type(() => OrderQuoteItemDto)
  items!: OrderQuoteItemDto[];

  @IsOptional()
  @IsString()
  @MaxLength(64)
  couponCode?: string;
}

export class CreateOrderDto extends OrderQuoteDto {}

function parseIntegerQuery(value: unknown): unknown {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    return value;
  }
  return Number(value);
}

export class OrderListQueryDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => parseIntegerQuery(value))
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  page = 1;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => parseIntegerQuery(value))
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @IsString()
  @MaxLength(255)
  email?: string;
}
