import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsNumber, Matches, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

// Any subset of the settings. SettingsService validates again (2 decimals).
export class UpdateSettingsDto {
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000)
  marketplaceDeliveryFee?: number;

  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000)
  laundryPickupFee?: number;

  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000)
  partnerEarningPerDelivery?: number;

  @IsOptional() @IsBoolean()
  maintenanceMode?: boolean;

  @IsOptional() @IsString() @MaxLength(300)
  maintenanceMessage?: string;

  // "Contact us" WhatsApp number. Any common format; stored as 233XXXXXXXXX.
  // An empty string removes it.
  @IsOptional() @IsString() @MaxLength(30)
  whatsappContactNumber?: string;

  // Gate partners on approved documents. Was missing here, so the strict
  // validation refused it and admins couldn't switch it on.
  @IsOptional() @IsBoolean()
  partnerDocumentsRequired?: boolean;

  // Laundry orders placed before this hour are collected the same evening.
  @IsOptional() @IsInt() @Min(0) @Max(20)
  laundryPickupCutoffHour?: number;

  // Marketplace commitment: delivery fee by weight class paid at checkout,
  // items paid on delivery.
  @IsOptional() @IsBoolean()
  marketplaceCommitmentEnabled?: boolean;

  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000)
  commitmentFeeNormal?: number;

  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000)
  commitmentFeeMedium?: number;

  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000)
  commitmentFeeHeavy?: number;

  // Seasonal discount on the commitment fee.
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100)
  commitmentDiscountPercent?: number;

  // Pre-order requests for a quote (older apps). Off: new ones are refused.
  @IsOptional() @IsBoolean()
  customPreOrdersEnabled?: boolean;

  // Marketplace delivery windows: most orders per window (0 = no limit),
  // weekdays closed every week (0 = Sunday ... 6 = Saturday) and closed
  // dates (holidays). The service checks them again.
  @IsOptional() @IsInt() @Min(0) @Max(10_000)
  marketplaceWindowCapacity?: number;

  @IsOptional() @IsArray() @ArrayMaxSize(6) @IsInt({ each: true }) @Min(0, { each: true }) @Max(6, { each: true })
  marketplaceClosedWeekdays?: number[];

  @IsOptional() @IsArray() @ArrayMaxSize(200) @Matches(/^\d{4}-\d{2}-\d{2}$/, { each: true })
  marketplaceClosedDates?: string[];
}
