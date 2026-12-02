import { IsBoolean, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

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
}
