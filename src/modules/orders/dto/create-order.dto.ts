import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsInt,
  IsNumber,
  Max,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { OrderType } from '@prisma/client';

export class OptionChoiceInput {
  @IsString()
  optionId: string;

  // How many of this option (e.g. 2 eggs). Defaults to 1.
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20)
  quantity?: number;
}

export class OrderItemInput {
  @IsOptional()
  @IsString()
  productId?: string;

  @IsOptional()
  @IsString()
  menuItemId?: string;

  // Marketplace: the size chosen, required when the product has sizes
  // (GET /marketplace/products/:id -> sizes).
  @IsOptional()
  @IsString()
  sizeId?: string;

  // Marketplace: one option id from each of the product's attributes
  // (GET /marketplace/products/:id -> attributes). Sizes go in sizeId.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  optionIds?: string[];

  @IsInt()
  @Min(1)
  @Max(100)
  quantity: number;

  // Food only: the customer's choices for a customisable item (see
  // GET /food/menu-items/:id -> optionGroups). The server works out the price.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => OptionChoiceInput)
  options?: OptionChoiceInput[];
}

export class CreateOrderDto {
  @IsEnum(OrderType)
  type: OrderType;

  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => OrderItemInput)
  items: OrderItemInput[];

  @IsOptional()
  @IsString()
  vendorName?: string;

  @IsOptional()
  @IsString()
  addressLabel?: string;

  // One of the customer's saved addresses. When sent, the server copies it
  // onto the order (and its coordinates onto the delivery) and ignores
  // addressLabel.
  @IsOptional()
  @IsString()
  addressId?: string;

  /**
   * @deprecated Ignored. The delivery fee is set by the server from the
   * vendor. Kept only so older app versions that still send it are not
   * rejected by the whitelist validation.
   */
  @IsOptional()
  @IsNumber()
  @Min(0)
  deliveryFee?: number;

  // A hint for the order screen (the real method is chosen at
  // POST /payments/initialize). Any cash choice is refused by the service.
  @IsOptional()
  @IsString()
  paymentMethod?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  // Marketplace only: the start of the delivery window the customer picked,
  // one of GET /orders/delivery-windows. Without it the earliest window is
  // used (older apps).
  @IsOptional()
  @IsDateString()
  deliveryWindowStart?: string;
}
