import { IsIn } from 'class-validator';
import { LaundryStatus } from '@prisma/client';

// Staff move an order through the washing stages. CANCELLED is set only by
// the unpaid-order sweep, so it is not accepted here.
export const STAFF_LAUNDRY_STATUSES = Object.values(LaundryStatus).filter(
  (s) => s !== LaundryStatus.CANCELLED,
);

export class UpdateLaundryStatusDto {
  @IsIn(STAFF_LAUNDRY_STATUSES)
  status: LaundryStatus;
}
