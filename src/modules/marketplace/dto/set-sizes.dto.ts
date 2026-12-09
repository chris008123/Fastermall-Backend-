import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsInt, IsOptional, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator';

export class SizeInputDto {
  // An existing size to keep; leave out for a new one.
  @IsOptional()
  @IsString()
  id?: string;

  // e.g. "XL" or "42". Stored in capitals.
  @IsString()
  @MaxLength(40)
  label: string;

  @IsInt()
  @Min(0)
  @Max(100000)
  stock: number;
}

// PUT /marketplace/products/:id/sizes: the full list, in display order.
// An empty list removes the sizes.
export class SetSizesDto {
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => SizeInputDto)
  sizes: SizeInputDto[];
}
