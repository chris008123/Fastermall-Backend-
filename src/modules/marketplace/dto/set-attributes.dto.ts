import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';

export class AttributeOptionInputDto {
  // An existing option to keep; leave out for a new one.
  @IsOptional()
  @IsString()
  id?: string;

  // e.g. "Brown".
  @IsString()
  @MaxLength(60)
  label: string;

  // One of the product's photos, shown when this option is picked.
  @IsOptional()
  @IsString()
  imageId?: string | null;

  // false: can't be chosen for now. Default true.
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class AttributeInputDto {
  @IsOptional()
  @IsString()
  id?: string;

  // e.g. "Color". Not "Size": sizes have their own list, with stock.
  @IsString()
  @MaxLength(60)
  name: string;

  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => AttributeOptionInputDto)
  options: AttributeOptionInputDto[];
}

// PUT /marketplace/products/:id/attributes: the full list, in display order.
// The service gives the exact limits their own error codes.
export class SetAttributesDto {
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => AttributeInputDto)
  attributes: AttributeInputDto[];
}
