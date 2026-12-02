import {
  IsArray,
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

class LaundryOrderItemDto {
  @IsString()
  catalogItemId: string;

  @IsInt()
  @Min(1)
  quantity: number;
}

export class CreateLaundryOrderDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => LaundryOrderItemDto)
  items: LaundryOrderItemDto[];

  @IsOptional()
  @IsString()
  instructions?: string;

  @IsOptional()
  @IsString()
  pickupMode?: string;

  // Ignored: collection and return are always 5–8 PM, worked out on the
  // server (see shared/utils/laundry-windows.ts). Still accepted so older
  // apps that send them keep working.
  @IsOptional()
  @IsDateString()
  pickupAt?: string;

  @IsOptional()
  @IsDateString()
  deliverAt?: string;

  @IsOptional()
  @IsString()
  estimatedKg?: string;

  // Hostel / room / landmark the rider collects the bag from.
  @IsOptional()
  @IsString()
  @MaxLength(300)
  addressLabel?: string;

  // One of the customer's saved addresses. When sent, the server copies it
  // onto the order and ignores addressLabel.
  @IsOptional()
  @IsString()
  addressId?: string;

  // The laundry vendor chosen in the app. Optional: the vendor is taken from
  // the items; when sent it must match them.
  @IsOptional()
  @IsString()
  @MaxLength(64)
  vendorId?: string;
}
