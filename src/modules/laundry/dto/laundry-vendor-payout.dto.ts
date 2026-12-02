import { IsDateString, IsIn, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

// Money an admin sent to a laundry vendor.
export class CreateLaundryVendorPayoutDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(1_000_000)
  amount: number;

  @IsOptional()
  @IsIn(['MOBILE_MONEY', 'CASH', 'BANK'])
  method?: string;

  // e.g. the mobile-money transaction id
  @IsOptional()
  @IsString()
  @MaxLength(100)
  reference?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

// ?from=YYYY-MM-DD&to=YYYY-MM-DD (to is exclusive), both optional.
export class LaundryStatementQueryDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}
