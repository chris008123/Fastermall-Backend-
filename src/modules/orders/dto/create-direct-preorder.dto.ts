import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { WindowSlot } from '../../../shared/utils/delivery-windows';

export class PreOrderPreviewQueryDto {
  @IsString()
  productId: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  quantity: number;
}

// POST /orders/preorder: one pre-order product, in any quantity.
export class CreateDirectPreOrderDto extends PreOrderPreviewQueryDto {
  @IsOptional()
  @IsString()
  sizeId?: string;

  // One option id from each of the product's attributes.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  optionIds?: string[];

  // The day is 3 days after the fee is paid; the customer picks the time.
  @IsIn(['MORNING', 'AFTERNOON'])
  slot: WindowSlot;

  // A saved address, or else addressLabel.
  @IsOptional()
  @IsString()
  addressId?: string;

  @IsOptional()
  @IsString()
  addressLabel?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}
