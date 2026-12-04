import { IsOptional, IsString, MaxLength } from 'class-validator';

export class RefusedOrderDto {
  /** What happened, for the records (optional). */
  @IsOptional()
  @IsString()
  @MaxLength(400)
  reason?: string;
}
