import { IsBoolean, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

// POST /staff/me/deletion-request
export class RequestDeletionDto {
  @IsString()
  @MaxLength(72)
  password!: string;

  // Still owed money: true means "I agree to lose it".
  @IsOptional()
  @IsBoolean()
  acceptLoseBalance?: boolean;
}

// POST /admin/partners/:staffId/delete (after the preview)
export class AdminDeletePartnerDto {
  // From GET /admin/partners/:staffId/deletion-preview, valid 5 minutes.
  @IsString()
  @MaxLength(200)
  token!: string;

  // The partner's full name, typed exactly.
  @IsString()
  @MaxLength(200)
  confirmName!: string;

  // "I understand this cannot be undone."
  @IsBoolean()
  understood!: boolean;

  @IsString()
  @MinLength(10)
  @MaxLength(300)
  reason!: string;

  // The admin's own password.
  @IsString()
  @MaxLength(72)
  password!: string;
}
