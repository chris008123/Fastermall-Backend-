import { IsIn, IsOptional, IsString } from 'class-validator';
import {
  ACCEPTED_PAYMENT_METHODS,
  AcceptedPaymentMethod,
  CASH_REMOVED_MESSAGE,
} from '../payment-methods';

export class InitializePaymentDto {
  @IsOptional()
  @IsString()
  orderId?: string;

  @IsOptional()
  @IsString()
  laundryOrderId?: string;

  // ORDER (default): what is due at checkout. BALANCE: a marketplace
  // commitment order's items, paid on delivery (Mobile Money only for now).
  @IsOptional()
  @IsIn(['ORDER', 'BALANCE'])
  purpose?: 'ORDER' | 'BALANCE';

  // CASH is refused: every payment goes through the online provider.
  @IsIn(ACCEPTED_PAYMENT_METHODS, {
    message: (args) =>
      String(args.value).toUpperCase() === 'CASH'
        ? CASH_REMOVED_MESSAGE
        : `method must be one of: ${ACCEPTED_PAYMENT_METHODS.join(', ')}`,
  })
  method: AcceptedPaymentMethod;
}
