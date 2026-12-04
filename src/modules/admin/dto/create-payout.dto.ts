import { IsIn, IsNotEmpty, IsNumber, IsOptional, IsString, Max, MaxLength, Min, ValidateIf } from 'class-validator';

export class CreatePayoutDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(100_000)
  amount: number;

  @IsOptional()
  @IsIn(['MOBILE_MONEY', 'CASH', 'BANK'])
  method?: string;

  // The mobile-money or bank transaction id: required unless paid in cash,
  // so every payout can be traced (4 Dec 2026).
  @ValidateIf((o: CreatePayoutDto) => o.method !== 'CASH' || o.reference !== undefined)
  @IsString()
  @IsNotEmpty({ message: 'reference (the transaction id) is required unless the payout was in cash' })
  @MaxLength(100)
  reference?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}
